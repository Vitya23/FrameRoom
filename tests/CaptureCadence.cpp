// One owned D3D window. The capture callback records timing only, never pixels.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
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

namespace {
std::vector<double> received;
std::atomic_bool finished;
steady_clock::time_point started;
double elapsed(){return duration<double,std::milli>(steady_clock::now()-started).count();}
int __stdcall collect(const void* pixels,int,int,int* width,int* height,int* fps){
    const double t=elapsed();
    *width=1920;*height=1080;
    *fps=t<3000||t>=5000?60:30;
    if(pixels)received.push_back(t);
    return t<8000;
}
bool check(double start,double end,int target,const std::vector<double>& times,bool required){
    auto first=std::lower_bound(times.begin(),times.end(),start);
    auto last=std::lower_bound(first,times.end(),end);
    if(last-first<2)return false;
    std::vector<double> gaps;
    for(auto i=first+1;i<last;i++)gaps.push_back(*i-*(i-1));
    std::sort(gaps.begin(),gaps.end());
    double rate=1000.*gaps.size()/(*(last-1)-*first);
    printf("%s %d: %.2f fps, %.2f / %.2f / %.2f ms median / p95 / max\n",target?"Capture":"Present",target,
        rate,gaps[gaps.size()/2],gaps[gaps.size()*95/100],gaps.back());
    return !required||std::abs(rate-target)<target*.05;
}
}
int main(){
    SetProcessDPIAware();winrt::init_apartment();
    const bool variable=winrt::Windows::Foundation::Metadata::ApiInformation::IsPropertyPresent(
        L"Windows.Graphics.Capture.GraphicsCaptureSession",L"MinUpdateInterval");
    HWND hwnd=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,L"STATIC",L"FrameRoom Cadence",WS_POPUP,42,52,320,180,nullptr,nullptr,GetModuleHandle(nullptr),nullptr);
    if(!hwnd)return 1;
    ShowWindow(hwnd,SW_SHOWNOACTIVATE);
    DXGI_SWAP_CHAIN_DESC d{};d.BufferDesc.Width=320;d.BufferDesc.Height=180;d.BufferDesc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;d.BufferCount=2;
    d.SampleDesc.Count=1;d.OutputWindow=hwnd;d.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;d.Windowed=TRUE;d.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
    com_ptr<ID3D11Device> dev;com_ptr<ID3D11DeviceContext> ctx;com_ptr<IDXGISwapChain> swap;
    check_hresult(D3D11CreateDeviceAndSwapChain(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,nullptr,0,D3D11_SDK_VERSION,&d,swap.put(),dev.put(),nullptr,ctx.put()));
    com_ptr<ID3D11Texture2D> tex;check_hresult(swap->GetBuffer(0,__uuidof(ID3D11Texture2D),tex.put_void()));
    com_ptr<ID3D11RenderTargetView> view;check_hresult(dev->CreateRenderTargetView(tex.get(),nullptr,view.put()));
    std::vector<double> presented;
    finished=false;started=steady_clock::now();
    HRESULT hr=E_FAIL;
    std::thread probe([&]{
        hr=::Capture(hwnd,1,&collect);
        if(FAILED(hr))printf("capture HRESULT %08lx\n",hr);
        finished=true;
    });
    MSG msg;
    while(!finished&&elapsed()<9100){
        while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
        float color[4]={.1f,.14f,.2f+.06f*float(sin(elapsed()*.003)),1};
        ctx->ClearRenderTargetView(view.get(),color);
        check_hresult(swap->Present(1,0));
        presented.push_back(elapsed());
    }
    probe.join();
    DestroyWindow(hwnd);
    if(FAILED(hr)||!check(500,7900,0,presented,false))return 1;
    const bool fast=variable&&presented.size()>elapsed()*.058;
    if(!fast)puts("No adjustable capture interval or slow input. Reporting 60 fps samples only.");
    bool ok=check(600,2900,60,received,fast);
    ok=check(3600,4900,30,received,true)&&ok;
    ok=check(5600,7900,60,received,fast)&&ok;
    return ok?0:1;
}
