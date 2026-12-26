// FrameRoom desktop HEVC. One caller thread owns the encoder and polls
// events. Only frames provided by that caller are visible to this component.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mferror.h>
#include <mftransform.h>
#include <strmif.h>
#include <codecapi.h>
#include <wrl/client.h>
#include <vector>
#include <memory>
#include <algorithm>
#include <limits>

namespace {
using Microsoft::WRL::ComPtr;
using Bytes=std::vector<BYTE>;
constexpr DWORD maxPayload=4u*1024u*1024u;
void check(HRESULT hr){
    if(FAILED(hr))throw hr;
}
struct Runtime {
    bool com=false,media=false;
    void start(){
        HRESULT hr=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
        if(hr!=RPC_E_CHANGED_MODE)check(hr);
        com=SUCCEEDED(hr);
        check(MFStartup(MF_VERSION,MFSTARTUP_FULL));media=true;
    }
    ~Runtime(){
        if(media)MFShutdown();
        if(com)CoUninitialize();
    }
};
struct Candidates {
    IMFActivate** list=nullptr;
    UINT32 count=0;
    ~Candidates(){
        for(UINT32 i=0;i<count;++i)list[i]->Release();
        CoTaskMemFree(list);
    }
};
struct Locked {
    IMFMediaBuffer* buf;
    BYTE* data=nullptr;
    DWORD length=0,capacity=0;
    explicit Locked(IMFMediaBuffer* b):buf(b){check(b->Lock(&data,&capacity,&length));}
    ~Locked(){buf->Unlock();}
};
ComPtr<IMFSample> sample(DWORD size,DWORD padding,const BYTE* data=nullptr){
    ComPtr<IMFSample> s;
    ComPtr<IMFMediaBuffer> b;
    check(MFCreateSample(&s));
    check(MFCreateAlignedMemoryBuffer(size,padding,&b));
    if(data){
        {Locked view(b.Get());memcpy(view.data,data,size);}
        check(b->SetCurrentLength(size));
    }
    check(s->AddBuffer(b.Get()));
    return s;
}
ComPtr<IMFMediaType> mediaType(REFGUID subtype,int w,int h,int fps){
    ComPtr<IMFMediaType> mt;
    check(MFCreateMediaType(&mt));
    check(mt->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
    check(mt->SetGUID(MF_MT_SUBTYPE,subtype));
    check(MFSetAttributeSize(mt.Get(),MF_MT_FRAME_SIZE,w,h));
    check(MFSetAttributeRatio(mt.Get(),MF_MT_FRAME_RATE,fps,1));
    check(MFSetAttributeRatio(mt.Get(),MF_MT_PIXEL_ASPECT_RATIO,1,1));
    check(mt->SetUINT32(MF_MT_INTERLACE_MODE,MFVideoInterlace_Progressive));
    return mt;
}
struct Encoder {
    ComPtr<IMFActivate> activation;
    ComPtr<IMFTransform> mft;
    ComPtr<IMFMediaEventGenerator> events;
    ComPtr<ICodecAPI> codec;
    DWORD input=0,output=0;
    MFT_OUTPUT_STREAM_INFO outInfo{};
    MFT_INPUT_STREAM_INFO inInfo{};
    int bytes=0,needed=0,ready=0;
    LONGLONG duration=0;
    Bytes params[3];
    ~Encoder(){
        if(mft){
            mft->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH,0);
            mft->ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING,0);
        }
        if(activation)activation->ShutdownObject();
    }
    HRESULT setting(REFGUID key,UINT32 value,bool boolean=false){
        if(!codec)return E_NOINTERFACE;
        VARIANT v{};
        if(boolean){v.vt=VT_BOOL;v.boolVal=value?VARIANT_TRUE:VARIANT_FALSE;}
        else {v.vt=VT_UI4;v.ulVal=value;}
        return codec->SetValue(&key,&v);
    }
    void open(IMFActivate* item,int w,int h,int fps,int kbits){
        bytes=w*h*3/2;duration=10000000/fps;
        activation=item;
        check(item->ActivateObject(IID_PPV_ARGS(&mft)));
        ComPtr<IMFAttributes> attrs;
        check(mft->GetAttributes(&attrs));
        check(attrs->SetUINT32(MF_TRANSFORM_ASYNC_UNLOCK,TRUE));
        attrs->SetUINT32(MF_LOW_LATENCY,TRUE);
        check(mft.As(&events));mft.As(&codec);
        HRESULT ids=mft->GetStreamIDs(1,&input,1,&output);
        if(ids!=E_NOTIMPL)check(ids);
        setting(CODECAPI_AVLowLatencyMode,1,true);
        setting(CODECAPI_AVEncCommonLowLatency,1,true);
        setting(CODECAPI_AVEncCommonRealTime,1,true);
        setting(CODECAPI_AVEncCommonRateControlMode,eAVEncCommonRateControlMode_CBR);
        // Ask for three average pictures in the HEVC CBR buffer (bytes).
        // Large refreshes can otherwise stall RTP for hundreds of ms.
        // Like the other CodecAPI hints, this can be ignored by the driver.
        setting(CODECAPI_AVEncCommonBufferSize,UINT32(kbits)*1000*3/(8*fps));
        setting(CODECAPI_AVEncMPVDefaultBPictureCount,0);
        setting(CODECAPI_AVEncMPVGOPSize,2*fps);
        auto out=mediaType(MFVideoFormat_HEVC,w,h,fps);
        check(out->SetUINT32(MF_MT_AVG_BITRATE,kbits*1000));
        check(out->SetUINT32(MF_MT_MPEG2_PROFILE,1)); // HEVC Main, 8-bit 4:2:0
        check(mft->SetOutputType(output,out.Get(),0));
        auto in=mediaType(MFVideoFormat_NV12,w,h,fps);
        check(in->SetUINT32(MF_MT_DEFAULT_STRIDE,w));
        check(mft->SetInputType(input,in.Get(),0));
        check(mft->GetInputStreamInfo(input,&inInfo));
        check(mft->GetOutputStreamInfo(output,&outInfo));
        check(mft->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,0));
        check(mft->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM,0));
    }
    void poll(){
        for(int i=0;i<64;i++){
            ComPtr<IMFMediaEvent> e;
            HRESULT hr=events->GetEvent(MF_EVENT_FLAG_NO_WAIT,&e);
            if(hr==MF_E_NO_EVENTS_AVAILABLE)return;
            check(hr);
            MediaEventType type;
            check(e->GetType(&type));
            check(e->GetStatus(&hr));check(hr);
            if(type==MEError)throw E_FAIL;
            if(type==METransformNeedInput)++needed;
            if(type==METransformHaveOutput)++ready;
            if(needed>1024||ready>1024)throw E_FAIL;
        }
    }
    int push(const BYTE* data,int length,LONGLONG ts,bool key){
        if(!data||length!=bytes||ts<0||ts>std::numeric_limits<LONGLONG>::max()/10)return -1;
        poll();if(!needed)return 0;
        auto s=sample(bytes,inInfo.cbAlignment?inInfo.cbAlignment-1:0,data);
        check(s->SetSampleTime(ts*10));check(s->SetSampleDuration(duration));
        if(key)setting(CODECAPI_AVEncVideoForceKeyFrame,1);
        HRESULT hr=mft->ProcessInput(input,s.Get(),0);
        if(hr==MF_E_NOTACCEPTING)return 0;
        check(hr);--needed;
        return 1;
    }
    // Parse Annex B start codes. Collect a complete parameter triple before
    // admitting any refresh frame to a viewer who may have just joined.
    int annex(const BYTE* data,DWORD length,BYTE* dst,int capacity,int* key){
        if(!data||!length||length>maxPayload)return -1;
        const BYTE* end=data+length;
        auto next=[end](const BYTE* p){
            while(end-p>=5){
                const BYTE* marker=static_cast<const BYTE*>(memchr(p+2,1,end-p-4));
                if(!marker)return end;
                if(marker[-1]==0&&marker[-2]==0)return marker;
                p=marker-1;
            }
            return end;
        };
        const BYTE* mark=next(data);
        if(mark==end)return -1;
        bool present[3]={};*key=0;
        while(mark!=end){
            int type=(mark[1]>>1)&63;
            if(type<32){*key=(type>=16&&type<=21);break;}
            const BYTE* following=next(mark+1);
            if(type>=32&&type<=34){
                auto& v=params[type-32];
                const BYTE* stop=following==end?end:following-2;
                while(stop>mark+1&&stop[-1]==0)--stop;
                if(stop<=mark+2||stop-mark>65536)return -1;
                v.assign({0,0,0,1});v.insert(v.end(),mark+1,stop);
                present[type-32]=true;
            }
            mark=following;
        }
        DWORD extra=0;
        if(*key&&!(present[0]&&present[1]&&present[2])){
            for(auto& v:params){
                if(v.empty()||extra+v.size()>size_t(capacity))return -1;
                memcpy(dst+extra,v.data(),v.size());extra+=DWORD(v.size());
            }
        }
        if(extra+length>DWORD(capacity)||extra+length>maxPayload)return -1;
        memcpy(dst+extra,data,length);
        return int(extra+length);
    }
    int read(BYTE* dst,int capacity,LONGLONG* ts,int* key){
        if(!dst||capacity<=0||!ts||!key)return -1;
        poll();if(!ready)return 0;
        MFT_OUTPUT_DATA_BUFFER out{};
        out.dwStreamID=output;
        ComPtr<IMFSample> s;
        if(!(outInfo.dwFlags&(MFT_OUTPUT_STREAM_PROVIDES_SAMPLES|MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES))){
            if(outInfo.cbSize>32u*1024u*1024u)return -1;
            s=sample(std::max<DWORD>(outInfo.cbSize,65536),outInfo.cbAlignment?outInfo.cbAlignment-1:0);
            out.pSample=s.Get();
        }
        DWORD status=0;
        HRESULT hr=mft->ProcessOutput(0,1,&out,&status);
        if(out.pEvents)out.pEvents->Release();
        if(out.pSample&&out.pSample!=s.Get())s.Attach(out.pSample);
        --ready;
        if(hr==MF_E_TRANSFORM_NEED_MORE_INPUT)return 0;
        check(hr);if(!s)return -1;
        LONGLONG time=0;
        check(s->GetSampleTime(&time));*ts=time/10;
        ComPtr<IMFMediaBuffer> buffer;check(s->ConvertToContiguousBuffer(&buffer));
        Locked view(buffer.Get());
        return annex(view.data,view.length,dst,capacity,key);
    }
};
struct Context {
    Runtime runtime;
    std::unique_ptr<Encoder> enc;
};
}
extern "C" __declspec(dllexport) void* __stdcall HevcOpen(int w,int h,int fps,int kbits) noexcept {
    if(w<2||h<2||(w|h)&1||std::max(w,h)>2560||std::min(w,h)>1440||
        (fps!=30&&fps!=60)||kbits<1||kbits>22000)return nullptr;
    try{
        auto c=std::make_unique<Context>();
        c->runtime.start();
        Candidates choices;
        MFT_REGISTER_TYPE_INFO input={MFMediaType_Video,MFVideoFormat_NV12};
        MFT_REGISTER_TYPE_INFO output={MFMediaType_Video,MFVideoFormat_HEVC};
        check(MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER,MFT_ENUM_FLAG_HARDWARE|MFT_ENUM_FLAG_SORTANDFILTER,
                        &input,&output,&choices.list,&choices.count));
        for(UINT32 i=0;i<choices.count;++i){
            try{
                c->enc=std::make_unique<Encoder>();
                c->enc->open(choices.list[i],w,h,fps,kbits);
                return c.release();
            }catch(...){c->enc.reset();}
        }
    }catch(...){}
    return nullptr;
}
extern "C" __declspec(dllexport) int __stdcall HevcPush(void* ctx,const BYTE* data,int length,LONGLONG ts,int forceKey) noexcept {
    try{return ctx?static_cast<Context*>(ctx)->enc->push(data,length,ts,forceKey!=0):-1;}catch(...){return -1;}
}
extern "C" __declspec(dllexport) int __stdcall HevcRead(void* ctx,BYTE* dst,int capacity,LONGLONG* ts,int* key) noexcept {
    try{return ctx?static_cast<Context*>(ctx)->enc->read(dst,capacity,ts,key):-1;}catch(...){return -1;}
}
extern "C" __declspec(dllexport) void __stdcall HevcClose(void* ctx) noexcept {
    try{delete static_cast<Context*>(ctx);}catch(...){}
}
