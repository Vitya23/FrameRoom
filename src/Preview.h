#pragma once

#include <dxgi1_3.h>
#include <cstdint>
#include <thread>
#include "PreviewShader.h"

namespace {
// A request is scoped to one callback on the capture thread. Only a frame
// callback can submit a new picture. Idle polls can just read its status.
struct PreviewRequest {
    inline static thread_local PreviewRequest* current=nullptr;
    PreviewRequest* previous=current;
    HWND existing=nullptr,requested=nullptr;
    int status=0;
    uint64_t presented=0;
    PreviewRequest(HWND window,int state,uint64_t count):existing(window),status(state),presented(count){current=this;}
    ~PreviewRequest(){current=previous;}
};

class Preview {
    template<class T> using Ptr=winrt::com_ptr<T>;
    static constexpr DXGI_FORMAT format=DXGI_FORMAT_R8G8B8A8_UNORM;
    struct Picture {
        HWND window=nullptr;
        UINT w=0,h=0;
        HANDLE shared=nullptr; // legacy DXGI resource handle, owned by texture
        Ptr<ID3D11Texture2D> texture;
        Ptr<ID3D11UnorderedAccessView> output;
        Ptr<IDXGIKeyedMutex> producer;
        std::atomic_int status{0};
        std::atomic<uint64_t> presented{0};
        std::atomic_bool ready{false};
        void create(ID3D11Device* gpu,HWND target,UINT width,UINT height){
            window=target;w=width;h=height;
            D3D11_TEXTURE2D_DESC d{};
            d.Width=w;d.Height=h;d.Format=format;
            d.MipLevels=d.ArraySize=d.SampleDesc.Count=1;
            d.BindFlags=D3D11_BIND_SHADER_RESOURCE|D3D11_BIND_RENDER_TARGET|D3D11_BIND_UNORDERED_ACCESS;
            d.MiscFlags=D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX;
            winrt::check_hresult(gpu->CreateTexture2D(&d,nullptr,texture.put()));
            winrt::check_hresult(gpu->CreateUnorderedAccessView(texture.get(),nullptr,output.put()));
            producer=texture.as<IDXGIKeyedMutex>();
            winrt::check_hresult(texture.as<IDXGIResource>()->GetSharedHandle(&shared));
        }
    };
    // A second context on the same adapter keeps DXGI's message pumping,
    // resizing and VSync off the capture/encoder thread.
    struct Presenter {
        HWND window=nullptr;
        Ptr<ID3D11Device> gpu;
        Ptr<ID3D11DeviceContext> context;
        Ptr<IDXGISwapChain2> chain;
        winrt::handle latency;
        std::shared_ptr<Picture> frame;
        Ptr<ID3D11Texture2D> source,buffer;
        Ptr<IDXGIKeyedMutex> consumer;
        ~Presenter(){
            buffer=nullptr;chain=nullptr;
            if(context)context->Flush();
        }
        void open(const Picture& p){
            window=p.window;
            Ptr<ID3D11Device> capture;
            p.texture->GetDevice(capture.put());
            Ptr<IDXGIAdapter> adapter;
            winrt::check_hresult(capture.as<IDXGIDevice>()->GetAdapter(adapter.put()));
            winrt::check_hresult(D3D11CreateDevice(adapter.get(),D3D_DRIVER_TYPE_UNKNOWN,nullptr,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,gpu.put(),nullptr,context.put()));
            Ptr<IDXGIFactory2> factory;
            winrt::check_hresult(adapter->GetParent(__uuidof(IDXGIFactory2),factory.put_void()));
            DXGI_SWAP_CHAIN_DESC1 desc{};
            desc.Width=p.w;desc.Height=p.h;desc.Format=format;desc.SampleDesc.Count=1;
            desc.BufferCount=2;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
            desc.Scaling=DXGI_SCALING_STRETCH;desc.AlphaMode=DXGI_ALPHA_MODE_IGNORE;
            desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
            desc.Flags=DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT;
            Ptr<IDXGISwapChain1> swap;
            winrt::check_hresult(factory->CreateSwapChainForHwnd(gpu.get(),window,&desc,nullptr,nullptr,swap.put()));
            factory->MakeWindowAssociation(window,DXGI_MWA_NO_ALT_ENTER);
            chain=swap.as<IDXGISwapChain2>();
            winrt::check_hresult(chain->SetMaximumFrameLatency(1));
            latency=winrt::handle{chain->GetFrameLatencyWaitableObject()};
            if(!latency)throw E_FAIL;
        }
        void attach(const std::shared_ptr<Picture>& next){
            if(frame==next)return;
            if(!chain)open(*next);
            if(frame&&(frame->w!=next->w||frame->h!=next->h)){
                buffer=nullptr;
                winrt::check_hresult(chain->ResizeBuffers(0,next->w,next->h,DXGI_FORMAT_UNKNOWN,
                    DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT));
            }
            if(!buffer)winrt::check_hresult(chain->GetBuffer(0,__uuidof(ID3D11Texture2D),buffer.put_void()));
            consumer=nullptr;source=nullptr;
            winrt::check_hresult(gpu->OpenSharedResource(next->shared,__uuidof(ID3D11Texture2D),source.put_void()));
            consumer=source.as<IDXGIKeyedMutex>();
            frame=next;
        }
        void copy(){
            if(WaitForSingleObject(latency.get(),250)!=WAIT_OBJECT_0)throw E_FAIL;
            if(consumer->AcquireSync(1,120)!=S_OK)throw E_FAIL;
            context->CopyResource(buffer.get(),source.get());
            winrt::check_hresult(consumer->ReleaseSync(0));
        }
    };
    std::shared_ptr<Picture> mailbox;
    winrt::handle wake;
    std::thread worker;
    std::atomic_bool done{false};
    Ptr<ID3D11ComputeShader> shader;
    HWND failed=nullptr;
    void run() noexcept {
        std::unique_ptr<Presenter> display;
        while(WaitForSingleObject(wake.get(),INFINITE)==WAIT_OBJECT_0&&!done.load()){
            auto p=std::atomic_load(&mailbox);
            if(!p||p->status.load()<0){display.reset();continue;}
            if(!p->ready.exchange(false))continue;
            try{
                if(display&&display->window!=p->window)display.reset();
                if(!display)display=std::make_unique<Presenter>();
                display->attach(p);
                display->copy();
                // copy() consumed the frame-latency signal. If the target
                // changed before Present, the next picture needs a new chain.
                if(p!=std::atomic_load(&mailbox)||done.load()){display.reset();continue;}
                HRESULT hr=display->chain->Present(1,0);
                winrt::check_hresult(hr);
                if(hr==S_OK){++p->presented;p->status.store(1);}
            }catch(...){p->status.store(-1);display.reset();}
        }
    }
    void disable() noexcept {
        if(std::atomic_exchange(&mailbox,std::shared_ptr<Picture>{})&&wake)SetEvent(wake.get());
        shader=nullptr;
    }
public:
    ~Preview(){
        if(worker.joinable()){
            done.store(true);SetEvent(wake.get());worker.join();
        }
    }
    PreviewRequest begin() const noexcept {
        auto p=std::atomic_load(&mailbox);
        return PreviewRequest(p?p->window:failed,p?p->status.load():(failed?-1:0),p?p->presented.load():0);
    }
    void send(HWND window,ID3D11Device* gpu,ID3D11DeviceContext* ctx,ID3D11ShaderResourceView* source,
              ID3D11Buffer* constants,ID3D11ComputeShader* restore,ID3D11UnorderedAccessView* target,
              UINT w,UINT h,float cropX,float cropY,UINT rotation) noexcept {
        if(failed!=window)failed=nullptr;
        if(!window||failed){disable();return;}
        try{
            auto p=std::atomic_load(&mailbox);
            if(p&&p->window==window&&p->status.load()<0)throw E_FAIL;
            RECT r{};
            if(!GetClientRect(window,&r))throw E_HANDLE;
            if(r.right<2||r.bottom<2){disable();return;}
            const float scale=std::min({1.f,2560.f/r.right,1440.f/r.bottom,
                std::max(float(w)/r.right,float(h)/r.bottom)});
            const UINT pw=std::max(2u,UINT(r.right*scale+.5f)),ph=std::max(2u,UINT(r.bottom*scale+.5f));
            if(!p||p->window!=window||p->w!=pw||p->h!=ph){
                if(!worker.joinable()){
                    wake=winrt::handle{CreateEventW(nullptr,FALSE,FALSE,nullptr)};
                    if(!wake)throw E_FAIL;
                    worker=std::thread([this]{run();});
                }
                if(!shader)winrt::check_hresult(gpu->CreateComputeShader(previewShader,sizeof(previewShader),nullptr,shader.put()));
                p=std::make_shared<Picture>();
                p->create(gpu,window,pw,ph);
                std::atomic_store(&mailbox,p);
            }
            // The display may be occluded, resizing or slower than capture.
            // Drop this preview only. Never wait on a GPU fence or Present.
            HRESULT lock=p->producer->AcquireSync(0,0);
            if(lock==WAIT_TIMEOUT)return;
            if(lock!=S_OK)throw E_FAIL;
            const float ratio=(float(r.right)*h)/(float(r.bottom)*w);
            struct {UINT width,height;float x,y;UINT rotation;float sx,sy;UINT pad;} data{
                pw,ph,cropX,cropY,rotation,std::max(1.f,ratio),std::max(1.f,1.f/ratio),0};
            ctx->UpdateSubresource(constants,0,nullptr,&data,0,0);
            auto uav=p->output.get();
            ctx->CSSetShader(shader.get(),nullptr,0);
            ctx->CSSetUnorderedAccessViews(0,1,&uav,nullptr);
            ctx->CSSetShaderResources(0,1,&source);
            ctx->Dispatch((pw+7)/8,(ph+7)/8,1);
            source=nullptr;
            ctx->CSSetShaderResources(0,1,&source);
            ctx->CSSetUnorderedAccessViews(0,1,&target,nullptr);
            ctx->CSSetShader(restore,nullptr,0);
            winrt::check_hresult(p->producer->ReleaseSync(1));
            p->ready.store(true);SetEvent(wake.get());
        }catch(...){failed=window;disable();}
    }
};
}

extern "C" __declspec(dllexport) int __stdcall PreviewTarget(HWND window) noexcept {
    auto request=PreviewRequest::current;
    if(!request)return -1;
    request->requested=window;
    return window&&request->existing==window?request->status:0;
}

extern "C" __declspec(dllexport) uint64_t __stdcall PreviewPresented() noexcept {
    auto request=PreviewRequest::current;
    return request?request->presented:0;
}
