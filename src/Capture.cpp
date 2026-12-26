// Windows Graphics Capture. One explicitly selected HWND or HMONITOR per
// invocation. Scale and convert on the GPU, never encode/decode a second time.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <roapi.h>
#include <dxgi1_2.h>
#include <dwmapi.h>
#include <algorithm>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.ApplicationModel.h>
#include <winrt/Windows.ApplicationModel.Core.h>
#include <winrt/Windows.Management.Deployment.h>
#include <winrt/Windows.Media.Miracast.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Security.Authorization.AppCapabilityAccess.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <atomic>
#include <chrono>
#include <memory>
#include "Scale.h"
#include "Preview.h"
using namespace winrt;
using namespace winrt::Windows::Graphics;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace std::chrono;

namespace {
using Consumer = int (__stdcall *)(const void*,int,int,int*,int*,int*);
struct Graphics {
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> ctx;
    com_ptr<ID3D11Texture2D> texture;
    com_ptr<ID3D11ShaderResourceView> view;
    com_ptr<ID3D11Buffer> sizes,output,readback;
    com_ptr<ID3D11UnorderedAccessView> target;
    UINT srcW=0,srcH=0,w=0,h=0;
    DXGI_FORMAT srcFormat=DXGI_FORMAT_UNKNOWN;
    Direct3D11::IDirect3DDevice graphics{nullptr};
    com_ptr<ID3D11ComputeShader> cs;
    Preview preview;

    // WGC and Desktop Duplication can stop delivering frames on a still
    // screen. Report the last asynchronous flip on the existing policy poll.
    int poll(Consumer consume,int& width,int& height,int& fps){
        auto request=preview.begin();
        return consume(nullptr,request.existing?-2:0,0,&width,&height,&fps);
    }

    explicit Graphics(IDXGIAdapter* adapter=nullptr) {
        check_hresult(D3D11CreateDevice(adapter,adapter?D3D_DRIVER_TYPE_UNKNOWN:D3D_DRIVER_TYPE_HARDWARE,nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,device.put(),nullptr,ctx.put()));
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device.as<IDXGIDevice>().get(),
            reinterpret_cast<IInspectable**>(put_abi(graphics))));
        check_hresult(device->CreateComputeShader(shader,sizeof(shader),nullptr,cs.put()));
        ctx->CSSetShader(cs.get(),nullptr,0);
        D3D11_SAMPLER_DESC sd{};
        sd.Filter=D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        sd.AddressU=sd.AddressV=sd.AddressW=D3D11_TEXTURE_ADDRESS_CLAMP;
        sd.ComparisonFunc=D3D11_COMPARISON_NEVER;
        sd.MaxLOD=D3D11_FLOAT32_MAX;
        com_ptr<ID3D11SamplerState> sampler;
        check_hresult(device->CreateSamplerState(&sd,sampler.put()));
        auto s=sampler.get();
        ctx->CSSetSamplers(0,1,&s);
        D3D11_BUFFER_DESC bd{};
        bd.ByteWidth=32;
        bd.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
        check_hresult(device->CreateBuffer(&bd,nullptr,sizes.put()));
        auto cb=sizes.get();
        ctx->CSSetConstantBuffers(0,1,&cb);
    }
    void allocate(UINT width,UINT height) {
        w=width;h=height;
        target=nullptr;output=nullptr;readback=nullptr;
        D3D11_BUFFER_DESC bd{};
        bd.ByteWidth=w*h*3/2;
        bd.BindFlags=D3D11_BIND_UNORDERED_ACCESS;
        check_hresult(device->CreateBuffer(&bd,nullptr,output.put()));
        bd.Usage=D3D11_USAGE_STAGING;
        bd.BindFlags=0;
        bd.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
        check_hresult(device->CreateBuffer(&bd,nullptr,readback.put()));
        D3D11_UNORDERED_ACCESS_VIEW_DESC ud{};
        ud.ViewDimension=D3D11_UAV_DIMENSION_BUFFER;
        ud.Format=DXGI_FORMAT_R32_UINT;
        ud.Buffer.NumElements=bd.ByteWidth/4;
        check_hresult(device->CreateUnorderedAccessView(output.get(),&ud,target.put()));
        auto uav=target.get();
        ctx->CSSetUnorderedAccessViews(0,1,&uav,nullptr);
    }
    bool deliver(com_ptr<ID3D11Texture2D> const& src,SizeInt32 size,Consumer consume,int& width,int& height,int& fps,
        DXGI_MODE_ROTATION rotation=DXGI_MODE_ROTATION_IDENTITY) {
        D3D11_TEXTURE2D_DESC desc{};
        src->GetDesc(&desc);

        if(size.Width<4||size.Height<2||size.Width>int(desc.Width)||size.Height>int(desc.Height))return true;
        // Sample an eligible capture surface directly. At 1440p60 this avoids
        // an extra 885 MB/s BGRA copy. Never hold the view past ReleaseFrame.
        com_ptr<ID3D11ShaderResourceView> direct;
        if((desc.BindFlags&D3D11_BIND_SHADER_RESOURCE)&&desc.SampleDesc.Count==1)
            device->CreateShaderResourceView(src.get(),nullptr,direct.put());
        if(!direct&&(srcW!=desc.Width||srcH!=desc.Height||srcFormat!=desc.Format)) {
            texture=nullptr;view=nullptr;
            srcW=desc.Width;srcH=desc.Height;srcFormat=desc.Format;
            desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
            desc.MiscFlags=0;desc.CPUAccessFlags=0;desc.Usage=D3D11_USAGE_DEFAULT;
            check_hresult(device->CreateTexture2D(&desc,nullptr,texture.put()));
            check_hresult(device->CreateShaderResourceView(texture.get(),nullptr,view.put()));
        }
        if(rotation==DXGI_MODE_ROTATION_ROTATE90||rotation==DXGI_MODE_ROTATION_ROTATE270)std::swap(size.Width,size.Height);
        double factor=std::min({1.,double(width)/size.Width,double(height)/size.Height});
        UINT dw=std::max(4u,UINT(size.Width*factor+1.99)&~3u);
        UINT dh=std::max(2u,UINT(size.Height*factor+.99)&~1u);
        if(w!=dw||h!=dh)allocate(dw,dh);
        bool rotated=rotation>DXGI_MODE_ROTATION_IDENTITY;
        struct { UINT w,h;float x,y; UINT rotation,pad[3]; } data{w,h,
            rotated?1.f/w:float(size.Width)/desc.Width/w,rotated?1.f/h:float(size.Height)/desc.Height/h,UINT(rotation),{}};
        ctx->UpdateSubresource(sizes.get(),0,nullptr,&data,0,0);
        if(!direct)ctx->CopyResource(texture.get(),src.get());
        auto srv=direct?direct.get():view.get();
        ctx->CSSetShaderResources(0,1,&srv);
        ctx->Dispatch((w+31)/32,(h+15)/16,1);
        srv=nullptr;
        ctx->CSSetShaderResources(0,1,&srv);
        ctx->CopyResource(readback.get(),output.get());
        D3D11_MAPPED_SUBRESOURCE map{};
        check_hresult(ctx->Map(readback.get(),0,D3D11_MAP_READ,0,&map));
        HWND window=nullptr;
        int ok;
        {
            auto request=preview.begin();
            ok=consume(map.pData,w,h,&width,&height,&fps);
            window=request.requested;
        }
        ctx->Unmap(readback.get(),0);
        if(ok)preview.send(window,device.get(),ctx.get(),direct?direct.get():view.get(),
            sizes.get(),cs.get(),target.get(),w,h,data.x*w,data.y*h,UINT(rotation));
        return ok!=0;
    }
    static com_ptr<ID3D11Texture2D> getTexture(Direct3D11CaptureFrame const& frame) {
        auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
        com_ptr<ID3D11Texture2D> src;
        check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D),src.put_void()));
        return src;
    }
};
// Windows 10 22H2 has no per-session WGC border control. These two
// backends implement the same scoped capture using Windows desktop APIs.
struct Pacer {
    winrt::handle timer{CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS)};
    steady_clock::time_point next=steady_clock::now();
    void wait(int fps){
        auto now=steady_clock::now();
        auto interval=microseconds(1000000/fps);
        if(next>now){
            auto us=duration_cast<microseconds>(next-now).count();
            LARGE_INTEGER due{};due.QuadPart=-10*us;
            if(timer&&SetWaitableTimer(timer.get(),&due,0,nullptr,nullptr,FALSE))
                WaitForSingleObject(timer.get(),45);
            else Sleep(static_cast<DWORD>(us/1000));
        }
        next=std::max(next+interval,steady_clock::now()+interval-microseconds(1000));
    }
};

// A window is always rendered by that window. Never sample a desktop
// rectangle for a window, even when the window is completely obscured.
struct PrintSurface {
    HDC dc=CreateCompatibleDC(nullptr);
    HBITMAP bitmap=nullptr;
    HGDIOBJ previous=nullptr;
    void* pixels=nullptr;
    int width=0,height=0;
    com_ptr<ID3D11Texture2D> upload;
    ~PrintSurface(){clear();if(dc)DeleteDC(dc);}
    void clear(){
        if(previous)SelectObject(dc,previous);
        if(bitmap)DeleteObject(bitmap);
        previous=nullptr;bitmap=nullptr;pixels=nullptr;upload=nullptr;
    }
    void resize(int w,int h){
        clear();
        if(!dc||w<4||h<2||w>16384||h>16384||int64_t(w)*h>34000000)throw hresult_invalid_argument();
        BITMAPINFO b{};
        b.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
        b.bmiHeader.biWidth=w;b.bmiHeader.biHeight=-h;
        b.bmiHeader.biPlanes=1;b.bmiHeader.biBitCount=32;b.bmiHeader.biCompression=BI_RGB;
        bitmap=CreateDIBSection(dc,&b,DIB_RGB_COLORS,&pixels,nullptr,0);
        if(!bitmap||!pixels)throw hresult_error(E_FAIL);
        previous=SelectObject(dc,bitmap);
        if(!previous)throw hresult_error(E_FAIL);
        width=w;height=h;
    }
    void uploadRegion(Graphics& gpu,RECT visible){
        UINT w=visible.right-visible.left,h=visible.bottom-visible.top;
        D3D11_TEXTURE2D_DESC desc{};
        if(upload)upload->GetDesc(&desc);
        if(desc.Width==w&&desc.Height==h)return;
        upload=nullptr;
        desc.Width=w;desc.Height=h;
        desc.MipLevels=desc.ArraySize=desc.SampleDesc.Count=1;
        desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        check_hresult(gpu.device->CreateTexture2D(&desc,nullptr,upload.put()));
    }
};
void window10(HWND hwnd,Consumer consume){
    Graphics gpu;
    PrintSurface surface;
    int width=0,height=0,fps=0;
    Pacer pacer;
    bool ready=false;
    while(consume(nullptr,0,0,&width,&height,&fps)){
        if(IsIconic(hwnd)){Sleep(65);continue;}
        if(!IsWindowVisible(hwnd))return;
        RECT rect{};DWORD flags=0;
        if(!GetWindowRect(hwnd,&rect)||(GetWindowDisplayAffinity(hwnd,&flags)&&flags!=WDA_NONE))return;
        int w=rect.right-rect.left,h=rect.bottom-rect.top;
        if(w<4||h<2){Sleep(40);continue;}
        if(w!=surface.width||h!=surface.height)surface.resize(w,h);
        // Match WGC's visible bounds, excluding transparent resize margins.
        RECT visible=rect,extended{};
        if(SUCCEEDED(DwmGetWindowAttribute(hwnd,DWMWA_EXTENDED_FRAME_BOUNDS,&extended,sizeof(extended)))&&
           extended.left>=rect.left&&extended.top>=rect.top&&extended.right<=rect.right&&extended.bottom<=rect.bottom&&
           extended.right-extended.left>=4&&extended.bottom-extended.top>=2)visible=extended;
        surface.uploadRegion(gpu,visible);
        pacer.wait(fps);
        memset(surface.pixels,0,size_t(w)*h*4);
        if(!PrintWindow(hwnd,surface.dc,PW_RENDERFULLCONTENT))throw hresult_error(E_FAIL);
        GdiFlush();
        if(!consume(nullptr,0,0,&width,&height,&fps))return;
        if(GetWindowDisplayAffinity(hwnd,&flags)&&flags!=WDA_NONE)return;
        if(!ready){
            if(!consume(nullptr,-1,0,&width,&height,&fps))return;
            ready=true;
        }
        auto pixels=static_cast<const uint32_t*>(surface.pixels)+size_t(visible.top-rect.top)*w+(visible.left-rect.left);
        gpu.ctx->UpdateSubresource(surface.upload.get(),0,nullptr,pixels,w*4,0);
        if(!gpu.deliver(surface.upload,{int(visible.right-visible.left),int(visible.bottom-visible.top)},consume,width,height,fps))return;
    }
}
com_ptr<IDXGIOutput1> outputFor(HMONITOR monitor,com_ptr<IDXGIAdapter1>& adapter){
    com_ptr<IDXGIFactory1> factory;
    check_hresult(CreateDXGIFactory1(__uuidof(IDXGIFactory1),factory.put_void()));
    for(UINT i=0;;++i){
        adapter=nullptr;
        HRESULT hr=factory->EnumAdapters1(i,adapter.put());
        if(hr==DXGI_ERROR_NOT_FOUND)break;
        check_hresult(hr);
        for(UINT j=0;;++j){
            com_ptr<IDXGIOutput> output;
            hr=adapter->EnumOutputs(j,output.put());
            if(hr==DXGI_ERROR_NOT_FOUND)break;
            check_hresult(hr);
            DXGI_OUTPUT_DESC d{};
            check_hresult(output->GetDesc(&d));
            if(d.AttachedToDesktop&&d.Monitor==monitor)return output.as<IDXGIOutput1>();
        }
    }
    throw hresult_error(DXGI_ERROR_NOT_FOUND);
}
void monitor10(HMONITOR monitor,Consumer consume){
    com_ptr<IDXGIAdapter1> adapter;
    auto output=outputFor(monitor,adapter);
    Graphics gpu(adapter.get());
    com_ptr<IDXGIOutputDuplication> desktop;
    check_hresult(output->DuplicateOutput(gpu.device.get(),desktop.put()));
    DXGI_OUTDUPL_DESC desc{};
    desktop->GetDesc(&desc);
    Pacer pacer;
    int width=0,height=0,fps=0;
    bool ready=false;
    while(gpu.poll(consume,width,height,fps)){
        pacer.wait(fps);
        DXGI_OUTDUPL_FRAME_INFO frame{};
        com_ptr<IDXGIResource> resource;
        HRESULT hr=desktop->AcquireNextFrame(90,&frame,resource.put());
        if(hr==DXGI_ERROR_WAIT_TIMEOUT)continue;
        check_hresult(hr);
        auto texture=resource.as<ID3D11Texture2D>();
        D3D11_TEXTURE2D_DESC image{};
        texture->GetDesc(&image);
        if(!ready){
            if(!consume(nullptr,-1,0,&width,&height,&fps))return;
            ready=true;
        }
        bool keep=gpu.deliver(texture,{int(image.Width),int(image.Height)},consume,width,height,fps,desc.Rotation);
        check_hresult(desktop->ReleaseFrame());
        if(!keep)return;
    }
}
void run(void* handle,int window,Consumer consume) {
    auto interop=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>();
    GraphicsCaptureItem item{nullptr};
    if(window)check_hresult(interop->CreateForWindow(static_cast<HWND>(handle),guid_of<GraphicsCaptureItem>(),put_abi(item)));
    else check_hresult(interop->CreateForMonitor(static_cast<HMONITOR>(handle),guid_of<GraphicsCaptureItem>(),put_abi(item)));
    auto closed=std::make_shared<std::atomic_bool>(false);
    auto revoke=item.Closed(auto_revoke,[closed](auto&&,auto&&){closed->store(true);});
    Graphics gpu;
    int width=0,height=0,fps=0;
    int policy=consume(nullptr,0,0,&width,&height,&fps);
    if(!policy)return;
    auto size=item.Size();
    constexpr auto format=DirectXPixelFormat::B8G8R8A8UIntNormalized;
    auto pool=Direct3D11CaptureFramePool::CreateFreeThreaded(gpu.graphics,format,2,size);
    auto arrived=std::make_shared<winrt::handle>(CreateEventW(nullptr,FALSE,FALSE,nullptr));
    auto events=pool.FrameArrived(auto_revoke,[arrived](auto&&,auto&&){SetEvent(arrived->get());});
    winrt::handle tick{CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS)};
    auto session=pool.CreateCaptureSession(item);
    // WGC rounds its update floor to a whole number of display refreshes.
    // A 16 ms floor on a 200 Hz display produces one frame every 20 ms.
    // For 60 fps let the existing timer and two-slot pool sample the latest
    // picture. Conversion, readback and encoding remain capped at the preset.
#ifdef NTDDI_WIN11_GE
    auto pacing=session.try_as<IGraphicsCaptureSession5>();
    winrt::Windows::Foundation::TimeSpan original{};
    int configured=0;
    auto setRate=[&]{
        if(!pacing||configured==fps)return;
        try{
            if(!configured)original=pacing.MinUpdateInterval();
            if(fps==60||configured==60)
                pacing.MinUpdateInterval(fps==60?decltype(original)::zero():original);
            configured=fps;
        }catch(winrt::hresult_error const&){pacing=nullptr;}
    };
#else
    auto setRate=[]{};
#endif
    // Let Windows enforce its capture indicator policy. Session3 isn't
    // available on Windows 10 22H2, and consent may be denied on newer PCs.
    auto setBorder=[&](int request){
        bool border=true;
        if(auto options=session.try_as<IGraphicsCaptureSession3>()){
            try{
                using winrt::Windows::Security::Authorization::AppCapabilityAccess::AppCapabilityAccessStatus;
                if(request==2){
                    auto access=GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless).get();
                    if(access==AppCapabilityAccessStatus::Allowed)options.IsBorderRequired(false);
                }else options.IsBorderRequired(true);
                border=options.IsBorderRequired();
            }catch(winrt::hresult_error const&){
                try{border=options.IsBorderRequired();}catch(...){}
            }
        }
        return consume(nullptr,-1,border?1:0,&width,&height,&fps);
    };
    if(!setBorder(policy)){
        events.revoke();session.Close();pool.Close();return;
    }
    setRate();
    session.StartCapture();
    auto next=steady_clock::now(),check=next;
    while(!closed->load()) {
        auto now=steady_clock::now();
        if(now>=check) {
            int requested=gpu.poll(consume,width,height,fps);
            if(!requested)break;
            setRate();
            if(requested!=policy){
                policy=requested;
                if(!setBorder(policy))break;
            }
            check=now+milliseconds(150);
        }
        if(tick&&now+microseconds(800)<next){
            LARGE_INTEGER due{};
            due.QuadPart=-10*duration_cast<microseconds>(next-now).count();
            if(SetWaitableTimer(tick.get(),&due,0,nullptr,nullptr,FALSE))
                WaitForSingleObject(tick.get(),40);
            now=steady_clock::now();
        } else if(!tick&&now+microseconds(1200)<next){Sleep(1);continue;}
        auto frame=pool.TryGetNextFrame();
        if(!frame){WaitForSingleObject(arrived->get(),120);continue;}
        // Prefer the newest available frame if the consumer briefly fell behind.
        if(auto newer=pool.TryGetNextFrame()){frame.Close();frame=std::move(newer);}
        auto actual=frame.ContentSize();
        if(actual.Width>0&&actual.Height>0&&(actual.Width!=size.Width||actual.Height!=size.Height)) {
            frame.Close();size=actual;
            pool.Recreate(gpu.graphics,format,2,size);
            continue;
        }
        bool keep=gpu.deliver(Graphics::getTexture(frame),actual,consume,width,height,fps);
        frame.Close();
        if(!keep)break;
        auto interval=microseconds(1000000/fps);
        next=std::max(next+interval,now+interval-microseconds(1500));
    }
    events.revoke();session.Close();pool.Close();
}
}
// Use the Windows receiver so that the OS owns consent, PIN and disconnect.
// Check registered apps for the current user, without relying on a localized title.
extern "C" __declspec(dllexport) int __stdcall WirelessDisplay(int launch) noexcept {
    if(FAILED(RoInitialize(RO_INIT_MULTITHREADED)))return 0;
    int result=0;
    try {
        winrt::Windows::Media::Miracast::MiracastReceiver receiver;
        result=static_cast<int>(receiver.GetStatus().WiFiStatus());
    }catch(...){}
    try {
        winrt::Windows::Management::Deployment::PackageManager manager;
        for(const auto& pack: manager.FindPackagesForUser(L"",L"Microsoft.PPIProjection_cw5n1h2txyewy")){
            if(pack.IsResourcePackage()||pack.IsFramework())continue;
            auto apps=pack.GetAppListEntriesAsync().get();
            if(!apps.Size())continue;
            result|=4;
            if(launch && (result&3)!=1 && apps.GetAt(0).LaunchAsync().get())result|=8;
            break;
        }
    }catch(...){}
    RoUninitialize();
    return result;
}
extern "C" __declspec(dllexport) HRESULT __stdcall Capture(void* handle,int window,Consumer consume) noexcept {
    HRESULT hr=RoInitialize(RO_INIT_MULTITHREADED);
    if(FAILED(hr))return hr;
    try {
        if(window==3)window10(static_cast<HWND>(handle),consume);
        else if(window==2)monitor10(static_cast<HMONITOR>(handle),consume);
        else run(handle,window,consume);
        hr=S_OK;
    }
    catch(...){hr=to_hresult();}
    RoUninitialize();
    return hr;
}
