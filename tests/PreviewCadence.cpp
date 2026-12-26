// Two synthetic windows owned by this process. The only capture targets are
// their HWNDs, created below. Never enumerate windows or sample the desktop.
// Measure the first capture alone, then sample the rendered preview separately.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11_1.h>
#include <cstdint>
#include <cstring>
#include <winrt/Windows.Foundation.Metadata.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <thread>
#include <vector>

using namespace std::chrono;
using namespace winrt;
using Consumer=int (__stdcall *)(const void*,int,int,int*,int*,int*);
extern "C" __declspec(dllimport) HRESULT __stdcall Capture(void*,int,Consumer);
extern "C" __declspec(dllimport) int __stdcall PreviewTarget(HWND);
extern "C" __declspec(dllimport) uint64_t __stdcall PreviewPresented() noexcept;

namespace {
int W=512,H=288;
constexpr double stopMs=12400;
HWND preview;
steady_clock::time_point started;
std::atomic_bool quitting,sourceDone,observerDone;
std::atomic_bool enabled;
double elapsed(){return duration<double,std::milli>(steady_clock::now()-started).count();}
double cpuMs(bool process){
    FILETIME start,end,kernel,user;
    BOOL ok=process?GetProcessTimes(GetCurrentProcess(),&start,&end,&kernel,&user):
                    GetThreadTimes(GetCurrentThread(),&start,&end,&kernel,&user);
    auto ticks=[](FILETIME t){return (ULONGLONG(t.dwHighDateTime)<<32)|t.dwLowDateTime;};
    return ok?double(ticks(user)+ticks(kernel))/10000.:-1;
}
struct Sample {double at,process,worker;int result;uint64_t shown;};
std::vector<Sample> samples;
int errors=0;
int __stdcall collect(const void* pixels,int,int,int* w,int* h,int* fps){
    *w=1920;*h=1080;*fps=60;
    const double t=elapsed();
    if(pixels){
        const bool draw=enabled.load()&&!quitting&&t<stopMs;
        const int status=PreviewTarget(draw?preview:nullptr);
        if(status<0||status>1||(!draw&&status==1))++errors;
        samples.push_back({t,cpuMs(true),cpuMs(false),status,PreviewPresented()});
    }
    return !quitting&&t<stopMs;
}

// This second capture only runs after the CPU measurements. Check that
// the rendered picture actually follows the grey ramp, not just Present.
// Retain only match counts, never a frame or screenshot.
int light=0,dark=0,checks=0;
double grey(double t){return .28+.14*std::sin((t-9000)*.00314159265359);}
int __stdcall observe(const void* pixels,int w,int h,int* width,int* height,int* fps){
    *width=384;*height=240;*fps=30;
    const double t=elapsed();
    if(pixels&&w>=4&&h>=2&&t>9200&&t<11400){
        const int y=static_cast<const BYTE*>(pixels)[(h/2)*w+w/2];
        const double value=grey(t);
        if(value>.375||value<.185){
            ++checks;
            if(std::abs(y-(16+219*value))<=21){
                if(value>.375)++light;
                else ++dark;
            }
        }
    }
    return !quitting&&t<11400;
}
bool report(const char* phase,double from,double until,bool draw,bool require60){
    auto find=[](double at){
        return std::lower_bound(samples.begin(),samples.end(),at,[](const Sample& s,double t){return s.at<t;});
    };
    auto first=find(from),end=find(until);
    if(end-first<2){printf("%s: no samples\n",phase);return false;}
    auto last=end-1;
    const double dt=last->at-first->at,rate=1000*(last-first)/dt;
    const double process=(last->process-first->process)*100/dt;
    const double worker=(last->worker-first->worker)*100/dt;
    std::vector<double> gaps;
    // Take deltas only within a stable phase. Resizing or disabling creates
    // a new counter, so crossing one of these boundaries invalidates a sample.
    if(last->shown<first->shown)return false;
    double actual=1000.*(last->shown-first->shown)/dt;
    int ready=first->result==1;
    for(auto it=first+1;it<end;++it){
        if(it->shown<(it-1)->shown)return false;
        ready+=it->result==1;
        gaps.push_back(it->at-(it-1)->at);
    }
    std::sort(gaps.begin(),gaps.end());
    int count=int(end-first);
    printf("%-10s capture %.2f fps, Present %.2f fps, p95 %.2f ms, ready %d/%d, CPU process %.2f%% worker %.2f%%\n",
           phase,rate,actual,gaps[gaps.size()*95/100],ready,count,process,worker);
    return first->process>=0&&first->worker>=0&&dt>=(until-from)*.85&&rate<=63&&
        (!require60||rate>=57)&&(draw?(ready>=count*.95&&actual>=rate*.90):(ready==0&&actual==0));
}
LRESULT CALLBACK procedure(HWND window,UINT msg,WPARAM w,LPARAM l){
    // Keep both HWNDs alive until the capture workers have exited.
    if(msg==WM_CLOSE){quitting=true;return 0;}
    return DefWindowProcW(window,msg,w,l);
}
HWND makeWindow(const wchar_t* name,int left,int width,int height){
    return CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,L"FrameRoom.PreviewCadence",name,
        WS_POPUP,left,44,width,height,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
}
}

// Scrolling synthetic blocks and a moving marker. Leave the centre
// unobstructed as a grey patch for the independent colour check.
void landscape(ID3D11DeviceContext1* ctx,ID3D11RenderTargetView* target,double t){
    constexpr float colors[][4]={{.19f,.28f,.35f,1},{.16f,.22f,.31f,1},{.12f,.17f,.24f,1}};
    for(int layer=0;layer<3;layer++){
        D3D11_RECT blocks[32];
        int n=0,pitch=120-24*layer;
        const int shift=int(t*(.15+.12*layer));
        for(int x=-shift%pitch,i=shift/pitch;x<W;x+=pitch,i++){
            int top=640+120*layer+int((i*89u+layer*53)%111);
            blocks[n++]={std::max(0,x),top,std::min(W,x+pitch),H};
        }
        ctx->ClearView(target,colors[layer],blocks,n);
    }
    const int x=int(W*(.5+.38*std::sin(t*.002))),y=330+int(70*std::cos(t*.004));
    const float mark[]={.22f,.72f,.67f,1};
    D3D11_RECT rects[]={{x-30,y-5,x+30,y+6},{x-18,y-15,x+5,y+16},{x-72,y-1,x-40,y+2}};
    ctx->ClearView(target,mark,rects,3);
}
int main(int argc,char** argv){
    bool full=argc==2&&std::strcmp(argv[1],"--fullhd")==0;
    if(full){W=1920;H=1080;}
    SetProcessDPIAware();
    winrt::init_apartment();
    const bool variable=winrt::Windows::Foundation::Metadata::ApiInformation::IsPropertyPresent(
        L"Windows.Graphics.Capture.GraphicsCaptureSession",L"MinUpdateInterval");
    WNDCLASSW wc{};
    wc.hInstance=GetModuleHandleW(nullptr);wc.lpfnWndProc=procedure;
    wc.lpszClassName=L"FrameRoom.PreviewCadence";
    if(!RegisterClassW(&wc))return 1;
    HWND source=makeWindow(L"FrameRoom synthetic source",full?0:32,W,H);
    preview=makeWindow(L"FrameRoom synthetic preview",full?W:32+W+16,full?640:320,full?360:180);
    if(!source||!preview||source==preview)return 1;
    DXGI_SWAP_CHAIN_DESC d{};
    d.BufferDesc.Width=W;d.BufferDesc.Height=H;d.BufferDesc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
    d.BufferCount=2;d.SampleDesc.Count=1;d.OutputWindow=source;d.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
    d.Windowed=TRUE;d.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
    com_ptr<ID3D11Device> dev;com_ptr<ID3D11DeviceContext> ctx;com_ptr<IDXGISwapChain> swap;
    check_hresult(D3D11CreateDeviceAndSwapChain(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,nullptr,0,
        D3D11_SDK_VERSION,&d,swap.put(),dev.put(),nullptr,ctx.put()));
    com_ptr<ID3D11Texture2D> tex;
    check_hresult(swap->GetBuffer(0,__uuidof(ID3D11Texture2D),tex.put_void()));
    com_ptr<ID3D11RenderTargetView> view;
    check_hresult(dev->CreateRenderTargetView(tex.get(),nullptr,view.put()));
    auto context1=ctx.as<ID3D11DeviceContext1>();
    ShowWindow(source,SW_SHOWNOACTIVATE);
    samples.reserve(850);
    started=steady_clock::now();
    HRESULT srcResult=E_FAIL,previewResult=E_FAIL;
    std::thread capture([&]{
        srcResult=::Capture(source,1,&collect);
        sourceDone=true;
    });
    std::thread observer;
    int state=0,presents=0;
    while(!sourceDone||(observer.joinable()&&!observerDone)){
        MSG msg;
        while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
        double t=elapsed();
        if(t>stopMs+1000)quitting=true;
        if(t>=3000&&state==0){ShowWindow(preview,SW_SHOWNOACTIVATE);enabled=true;++state;}
        if(t>=6000&&state==1){
            if(!SetWindowPos(preview,nullptr,0,0,full?544:384,full?340:240,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE))quitting=true;
            ++state;
        }
        if(t>=7000&&state==2){enabled=false;ShowWindow(preview,SW_HIDE);++state;}
        if(t>=8000&&state==3){ShowWindow(preview,SW_SHOWNOACTIVATE);enabled=true;++state;}
        if(t>=9000&&state==4){
            observer=std::thread([&]{
                previewResult=::Capture(preview,1,&observe);
                observerDone=true;
            });
            ++state;
        }
        if(t>=11600&&state==5){enabled=false;++state;}
        const float level=float(grey(t));
        float color[4]={level,level,level,1};
        ctx->ClearRenderTargetView(view.get(),color);
        if(full)landscape(context1.get(),view.get(),t);
        if(FAILED(swap->Present(1,0)))quitting=true;
        ++presents;
    }
    capture.join();if(observer.joinable())observer.join();
    double rate=1000.*presents/elapsed();
    DestroyWindow(preview);DestroyWindow(source);
    printf("Source %dx%d %.2f fps. CPU percentages normalized to one logical core.\n",W,H,rate);
    printf("Capture %08lx, preview probe %08lx, errors %d, grey ramp high/low/total %d/%d/%d\n",
        srcResult,previewResult,errors,light,dark,checks);
    const bool fast=variable&&rate>=58;
    if(!fast)puts("System capture interval or source rate limited. No 60 FPS assertion.");
    bool ok=!quitting&&SUCCEEDED(srcResult)&&SUCCEEDED(previewResult)&&state==6&&errors==0&&
        light>=4&&dark>=4&&(light+dark)>=checks*.7;
    ok=report("Off",550,2900,false,fast)&&ok;
    ok=report("On",3550,5900,true,fast)&&ok;
    ok=report("Resize",6200,6950,true,fast)&&ok;
    ok=report("Hidden",7150,7950,false,fast)&&ok;
    ok=report("Restored",8250,8950,true,fast)&&ok;
    ok=report("Detached",11750,12350,false,fast)&&ok;
    return ok?0:1;
}
