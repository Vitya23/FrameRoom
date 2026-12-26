#pragma once

// One D3D11 device for decoding, the bounded picture pool and presentation.
// Only the presentation thread touches the swap chain. The MFT may also use
// the immediate context, so enable the runtime's multithread protection.
#include <windows.h>
#include <d3d10_1.h>
#include <d3d11.h>
#include <dxgi1_3.h>
#include <wrl/client.h>

class PlayerRenderer {
    template<class T> using Ptr=Microsoft::WRL::ComPtr<T>;
    static constexpr DXGI_FORMAT format=DXGI_FORMAT_B8G8R8A8_UNORM;
    HWND target=nullptr;
    UINT width=0,height=0,outputW=0,outputH=0;
    HANDLE available=nullptr;
    Ptr<ID3D11Device> gpu;
    Ptr<ID3D11DeviceContext> context;
    Ptr<ID3D11VideoDevice> video;
    Ptr<ID3D11VideoContext> commands;
    Ptr<IDXGISwapChain2> chain;
    Ptr<ID3D11VideoProcessorEnumerator> formats;
    Ptr<ID3D11VideoProcessor> processor;
    Ptr<ID3D11VideoProcessorOutputView> output;

    static void check(HRESULT hr){if(FAILED(hr))throw hr;}
    static UINT extent(LONG size){
        // Keep the video processor's output even when the panel has an odd
        // number of pixels. DXGI stretches the last pixel to the client edge.
        if(size>16384)throw E_INVALIDARG;
        return size<2?2u:UINT(size)&~1u;
    }
    static RECT fit(UINT w,UINT h,UINT panelW,UINT panelH){
        UINT x=panelW,y=panelH;
        if(w*panelH>h*panelW)y=extent((panelW*h+w/2)/w);
        else x=extent((panelH*w+h/2)/h);
        LONG left=(panelW-x)/2,top=(panelH-y)/2;
        return {left,top,left+LONG(x),top+LONG(y)};
    }
    void prepare(UINT w,UINT h){
        if(output&&w==outputW&&h==outputH)return;
        // The back buffer cannot be resized while a video output view still
        // refers to it. No queued picture in the caller owns a DXGI buffer.
        output.Reset();
        processor.Reset();
        formats.Reset();
        if(w!=outputW||h!=outputH){
            check(chain->ResizeBuffers(0,w,h,DXGI_FORMAT_UNKNOWN,DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT));
            outputW=w;outputH=h;
        }
        D3D11_VIDEO_PROCESSOR_CONTENT_DESC desc{};
        desc.InputFrameFormat=D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
        desc.InputWidth=width;desc.InputHeight=height;
        desc.OutputWidth=w;desc.OutputHeight=h;
        // One progressive output per input. Timing belongs to the pacer.
        desc.InputFrameRate=desc.OutputFrameRate={60,1};
        desc.Usage=D3D11_VIDEO_USAGE_OPTIMAL_SPEED;
        check(video->CreateVideoProcessorEnumerator(&desc,&formats));
        UINT in=0,out=0;
        check(formats->CheckVideoProcessorFormat(DXGI_FORMAT_NV12,&in));
        check(formats->CheckVideoProcessorFormat(format,&out));
        if(!(in&D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_INPUT)||
           !(out&D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_OUTPUT))throw DXGI_ERROR_UNSUPPORTED;
        check(video->CreateVideoProcessor(formats.Get(),0,&processor));
        auto p=processor.Get();
        RECT source{0,0,LONG(width),LONG(height)},dest=fit(width,height,w,h),all{0,0,LONG(w),LONG(h)};
        commands->VideoProcessorSetStreamFrameFormat(p,0,D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
        commands->VideoProcessorSetStreamAutoProcessingMode(p,0,FALSE);
        commands->VideoProcessorSetStreamSourceRect(p,0,TRUE,&source);
        commands->VideoProcessorSetStreamDestRect(p,0,TRUE,&dest);
        commands->VideoProcessorSetOutputTargetRect(p,TRUE,&all);
        D3D11_VIDEO_COLOR black{};
        black.RGBA.A=1;
        commands->VideoProcessorSetOutputBackgroundColor(p,FALSE,&black);
        D3D11_VIDEO_PROCESSOR_COLOR_SPACE limited{},full{};
        limited.YCbCr_Matrix=1; // BT.709, matching the FrameRoom NV12 encoder input
        limited.Nominal_Range=D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235;
        full.Nominal_Range=D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255;
        commands->VideoProcessorSetStreamColorSpace(p,0,&limited);
        commands->VideoProcessorSetOutputColorSpace(p,&full);
        Ptr<ID3D11Texture2D> buffer;
        check(chain->GetBuffer(0,IID_PPV_ARGS(&buffer)));
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC view{};
        view.ViewDimension=D3D11_VPOV_DIMENSION_TEXTURE2D;
        check(video->CreateVideoProcessorOutputView(buffer.Get(),formats.Get(),&view,&output));
    }

public:
    PlayerRenderer()=default;
    PlayerRenderer(const PlayerRenderer&)=delete;
    PlayerRenderer& operator=(const PlayerRenderer&)=delete;
    ~PlayerRenderer(){
        if(available)CloseHandle(available);
        output.Reset();processor.Reset();formats.Reset();chain.Reset();
        // Drain deferred D3D object destruction before another flip chain is
        // attached to this same HWND after a stream change.
        if(context){context->ClearState();context->Flush();}
    }
    ID3D11Device* device() const{return gpu.Get();}
    HANDLE latency() const{return available;}

    void open(HWND hwnd,int w,int h){
        if(gpu||!hwnd||w<2||h<2||w>2560||h>2560||(w>1440&&h>1440)||((w|h)&1))throw E_INVALIDARG;
        target=hwnd;width=w;height=h;
        const UINT flags=D3D11_CREATE_DEVICE_VIDEO_SUPPORT|D3D11_CREATE_DEVICE_BGRA_SUPPORT;
        check(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,flags,nullptr,0,
            D3D11_SDK_VERSION,&gpu,nullptr,&context));
        Ptr<ID3D10Multithread> threads;
        check(context.As(&threads));
        threads->SetMultithreadProtected(TRUE);
        check(gpu.As(&video));check(context.As(&commands));
        Ptr<IDXGIDevice> dxgi;
        Ptr<IDXGIAdapter> adapter;
        Ptr<IDXGIFactory2> factory;
        check(gpu.As(&dxgi));
        check(dxgi->GetAdapter(&adapter));
        check(adapter->GetParent(IID_PPV_ARGS(&factory)));
        RECT bounds{};
        if(!GetClientRect(target,&bounds))throw E_HANDLE;
        DXGI_SWAP_CHAIN_DESC1 desc{};
        desc.Width=outputW=extent(bounds.right);desc.Height=outputH=extent(bounds.bottom);
        desc.Format=format;desc.BufferCount=2;desc.SampleDesc.Count=1;
        desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
        desc.Scaling=DXGI_SCALING_STRETCH;
        desc.AlphaMode=DXGI_ALPHA_MODE_IGNORE;
        desc.Flags=DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT;
        Ptr<IDXGISwapChain1> swap;
        check(factory->CreateSwapChainForHwnd(gpu.Get(),target,&desc,nullptr,nullptr,&swap));
        factory->MakeWindowAssociation(target,DXGI_MWA_NO_ALT_ENTER);
        check(swap.As(&chain));
        check(chain->SetMaximumFrameLatency(1));
        available=chain->GetFrameLatencyWaitableObject();
        if(!available)throw E_FAIL;
    }

    // Return the decoder's slice immediately. Keep only compact NV12 data
    // on the GPU until its deadline; late pictures never need conversion.
    void convert(ID3D11Texture2D* nv12,UINT slice,Ptr<ID3D11Texture2D>& picture){
        if(!chain||!nv12)throw E_INVALIDARG;
        D3D11_TEXTURE2D_DESC src{};
        nv12->GetDesc(&src);
        if(src.Format!=DXGI_FORMAT_NV12||src.SampleDesc.Count!=1||src.MipLevels!=1||
           slice>=src.ArraySize||src.Width<width||src.Height<height||
           src.Width>4096||src.Height>4096)throw E_INVALIDARG;
        if(!picture){
            D3D11_TEXTURE2D_DESC dest{};
            dest.Width=width;dest.Height=height;
            dest.MipLevels=dest.ArraySize=dest.SampleDesc.Count=1;
            dest.Format=DXGI_FORMAT_NV12;dest.Usage=D3D11_USAGE_DEFAULT;
            check(gpu->CreateTexture2D(&dest,nullptr,&picture));
        }
        D3D11_BOX rect{0,0,0,width,height,1};
        context->CopySubresourceRegion(picture.Get(),0,0,0,0,nv12,slice,&rect);
    }
    void present(ID3D11Texture2D* picture){
        if(!chain||!picture)throw E_INVALIDARG;
        RECT bounds{};
        if(!GetClientRect(target,&bounds))throw E_HANDLE;
        prepare(extent(bounds.right),extent(bounds.bottom));
        Ptr<ID3D11VideoProcessorInputView> input;
        D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC view{};
        view.ViewDimension=D3D11_VPIV_DIMENSION_TEXTURE2D;
        check(video->CreateVideoProcessorInputView(picture,formats.Get(),&view,&input));
        D3D11_VIDEO_PROCESSOR_STREAM stream{};
        stream.Enable=TRUE;stream.pInputSurface=input.Get();
        check(commands->VideoProcessorBlt(processor.Get(),output.Get(),0,1,&stream));
        check(chain->Present(1,0));
    }
};
