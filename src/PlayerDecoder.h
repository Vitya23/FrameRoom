#pragma once

// Synchronous Windows decoders can use DXVA via a D3D11 device manager.
// The player calls this on its MTA worker, between MFStartup and MFShutdown.
// Unsupported codecs, output formats or devices fail back to the web player.
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <d3d11.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mferror.h>
#include <mftransform.h>
#include <strmif.h>
#include <codecapi.h>
#include <wrl/client.h>

class PlayerDecoder {
    template<class T> using Ptr=Microsoft::WRL::ComPtr<T>;
    struct Candidates {
        IMFActivate** list=nullptr;
        UINT32 count=0;
        ~Candidates(){
            for(UINT32 i=0;i<count;++i)list[i]->Release();
            CoTaskMemFree(list);
        }
    };
    Ptr<ID3D11Device> device;
    Ptr<IMFDXGIDeviceManager> manager;
    Ptr<IMFActivate> activation;
    Ptr<IMFTransform> decoder;
    // Keep the sample (not just the array texture) until the caller has
    // submitted its video processor blit. A decoder can reuse array slices.
    Ptr<IMFSample> held;
    DWORD input=0,output=0,alignment=0;
    UINT width=0,height=0;
    bool avc=false;
    static constexpr int capacity=16;
    int start=0,pending=0;
    int64_t stamps[capacity]{};
    int64_t lastInput=-1;
    static void check(HRESULT hr){if(FAILED(hr))throw hr;}
    void close() noexcept {
        held.Reset();
        if(decoder){
            decoder->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH,0);
            decoder->ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING,0);
            decoder->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER,0);
            decoder.Reset();
        }
        if(activation){activation->ShutdownObject();activation.Reset();}
    }
    bool sizeOK(UINT w,UINT h) const noexcept {
        // H.264 macroblocks and HEVC coding units may pad coded surfaces.
        return w>=width&&h>=height&&w-width<128&&h-height<128;
    }
    void selectOutput(){
        for(DWORD i=0;i<64;i++){
            Ptr<IMFMediaType> type;
            check(decoder->GetOutputAvailableType(output,i,&type));
            GUID format{};
            if(FAILED(type->GetGUID(MF_MT_SUBTYPE,&format))||format!=MFVideoFormat_NV12)continue;
            UINT w,h;
            check(MFGetAttributeSize(type.Get(),MF_MT_FRAME_SIZE,&w,&h));
            if(!sizeOK(w,h))throw HRESULT(MF_E_INVALIDMEDIATYPE);
            check(decoder->SetOutputType(output,type.Get(),0));
            return;
        }
        throw HRESULT(MF_E_INVALIDMEDIATYPE);
    }
    void configure(IMFActivate* item,REFGUID codec){
        activation=item;
        check(item->ActivateObject(IID_PPV_ARGS(&decoder)));
        Ptr<IMFAttributes> attrs;
        check(decoder->GetAttributes(&attrs));
        if(!MFGetAttributeUINT32(attrs.Get(),MF_SA_D3D11_AWARE,FALSE)||
            MFGetAttributeUINT32(attrs.Get(),MF_TRANSFORM_ASYNC,FALSE))throw HRESULT(MF_E_UNSUPPORTED_D3D_TYPE);
        attrs->SetUINT32(MF_LOW_LATENCY,TRUE);
        Ptr<ICodecAPI> api;
        if(SUCCEEDED(decoder.As(&api))){
            VARIANT mode{};mode.vt=VT_BOOL;mode.boolVal=VARIANT_TRUE;
            // The Microsoft H.264 decoder uses VT_UI4 for low latency.
            if(avc){mode.vt=VT_UI4;mode.ulVal=1;}
            api->SetValue(&CODECAPI_AVLowLatencyMode,&mode);
        }
        check(decoder->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER,reinterpret_cast<ULONG_PTR>(manager.Get())));
        input=output=0;
        HRESULT ids=decoder->GetStreamIDs(1,&input,1,&output);
        if(ids!=E_NOTIMPL)check(ids);
        Ptr<IMFMediaType> type;
        check(MFCreateMediaType(&type));
        check(type->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
        check(type->SetGUID(MF_MT_SUBTYPE,codec));
        check(type->SetUINT32(MF_MT_INTERLACE_MODE,MFVideoInterlace_Progressive));
        check(MFSetAttributeSize(type.Get(),MF_MT_FRAME_SIZE,width,height));
        check(MFSetAttributeRatio(type.Get(),MF_MT_FRAME_RATE,60,1));
        check(MFSetAttributeRatio(type.Get(),MF_MT_PIXEL_ASPECT_RATIO,1,1));
        check(decoder->SetInputType(input,type.Get(),0));
        selectOutput();
        MFT_INPUT_STREAM_INFO info{};
        check(decoder->GetInputStreamInfo(input,&info));
        alignment=info.cbAlignment?info.cbAlignment-1:0;
        check(decoder->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,0));
        check(decoder->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM,0));
    }
public:
    PlayerDecoder()=default;
    PlayerDecoder(const PlayerDecoder&)=delete;
    PlayerDecoder& operator=(const PlayerDecoder&)=delete;
    ~PlayerDecoder(){close();}
    void open(ID3D11Device* d,int codec,int w,int h){
        if(!d||decoder||(codec!=1&&codec!=2)||w<2||h<2||((w|h)&1)||
           w>2560||h>2560||(w>1440&&h>1440))throw HRESULT(E_INVALIDARG);
        device=d;width=w;height=h;avc=codec==1;
        UINT token=0;
        check(MFCreateDXGIDeviceManager(&token,&manager));
        check(manager->ResetDevice(d,token));
        MFT_REGISTER_TYPE_INFO in={MFMediaType_Video,codec==1?MFVideoFormat_H264:MFVideoFormat_HEVC};
        MFT_REGISTER_TYPE_INFO out={MFMediaType_Video,MFVideoFormat_NV12};
        Candidates candidates;
        check(MFTEnumEx(MFT_CATEGORY_VIDEO_DECODER,MFT_ENUM_FLAG_SYNCMFT|MFT_ENUM_FLAG_SORTANDFILTER,
                        &in,&out,&candidates.list,&candidates.count));
        HRESULT reason=MF_E_TOPO_CODEC_NOT_FOUND;
        for(UINT32 i=0;i<candidates.count;i++){
            try{configure(candidates.list[i],in.guidSubtype);return;}
            catch(HRESULT hr){reason=hr;close();}
        }
        throw reason;
    }
    bool push(const uint8_t* data,int bytes,int64_t ptsUs,bool key){
        if(!decoder||!data||bytes<4||bytes>4*1024*1024||ptsUs<=lastInput||
           ptsUs>INT64_MAX/10||(lastInput<0&&!key))throw HRESULT(E_INVALIDARG);
        if(data[0]||data[1]||(data[2]!=1&&(data[2]||data[3]!=1)))throw HRESULT(MF_E_INVALID_STREAM_DATA);
        if(pending>=capacity)throw HRESULT(MF_E_NOTACCEPTING);
        // The synchronous AVC decoder otherwise waits for the next access
        // unit, stranding the final picture of a still desktop. Supply an
        // access unit delimiter to the decoder only, after verification.
        static constexpr BYTE aud[]={0,0,0,1,9,0xf0};
        DWORD size=DWORD(bytes)+(avc?DWORD(sizeof(aud)):0);
        Ptr<IMFMediaBuffer> buffer;
        check(MFCreateAlignedMemoryBuffer(size,alignment,&buffer));
        BYTE* dst=nullptr;
        check(buffer->Lock(&dst,nullptr,nullptr));
        std::memcpy(dst,data,bytes);
        if(avc)std::memcpy(dst+bytes,aud,sizeof(aud));
        check(buffer->Unlock());
        check(buffer->SetCurrentLength(size));
        Ptr<IMFSample> s;
        check(MFCreateSample(&s));
        check(s->AddBuffer(buffer.Get()));
        check(s->SetSampleTime(ptsUs*10));
        check(s->SetSampleDuration(lastInput<0||ptsUs-lastInput>1000000?166667:(ptsUs-lastInput)*10));
        if(lastInput<0)check(s->SetUINT32(MFSampleExtension_Discontinuity,TRUE));
        if(key)check(s->SetUINT32(MFSampleExtension_CleanPoint,TRUE));
        HRESULT hr=decoder->ProcessInput(input,s.Get(),0);
        if(hr==MF_E_NOTACCEPTING)return false;
        check(hr);
        stamps[(start+pending)%capacity]=ptsUs;
        lastInput=ptsUs;++pending;return true;
    }
    bool read(Ptr<ID3D11Texture2D>& texture,UINT& slice,int64_t& ptsUs){
        held.Reset();texture.Reset();
        if(!pending)return false;
        for(int attempt=0;attempt<4;++attempt){
            MFT_OUTPUT_DATA_BUFFER out{};
            out.dwStreamID=output;
            DWORD status=0;
            HRESULT hr=decoder->ProcessOutput(0,1,&out,&status);
            if(out.pEvents)out.pEvents->Release();
            held.Attach(out.pSample);
            if(hr==MF_E_TRANSFORM_NEED_MORE_INPUT)return false;
            if(hr==MF_E_TRANSFORM_STREAM_CHANGE){
                held.Reset();selectOutput();continue;
            }
            check(hr);
            if(!held)throw HRESULT(E_UNEXPECTED);
            // The AVC transform can synthesize timestamps after an AUD.
            // FrameRoom's low-delay stream has one complete picture per
            // sample, in display order. Preserve the sender's PTS exactly.
            int64_t stamp=stamps[start];
            if(!avc){
                LONGLONG time=0;
                check(held->GetSampleTime(&time));
                if(time/10!=stamp)throw HRESULT(MF_E_INVALID_TIMESTAMP);
            }
            Ptr<IMFMediaBuffer> buffer;
            check(held->GetBufferByIndex(0,&buffer));
            Ptr<IMFDXGIBuffer> dxgi;
            check(buffer.As(&dxgi));
            check(dxgi->GetResource(IID_PPV_ARGS(&texture)));
            check(dxgi->GetSubresourceIndex(&slice));
            D3D11_TEXTURE2D_DESC desc{};
            texture->GetDesc(&desc);
            Ptr<ID3D11Device> source;
            texture->GetDevice(&source);
            if(source.Get()!=device.Get()||desc.Format!=DXGI_FORMAT_NV12||!sizeOK(desc.Width,desc.Height)||
               desc.SampleDesc.Count!=1||desc.MipLevels!=1||slice>=desc.ArraySize)throw HRESULT(MF_E_INVALIDMEDIATYPE);
            ptsUs=stamp;start=(start+1)%capacity;--pending;
            return true;
        }
        throw HRESULT(MF_E_TRANSFORM_STREAM_CHANGE);
    }
};
