// One MTA worker owns decode, GPU picture storage, presentation and teardown.
// No HWND, COM object, OS handle or pointer is accepted from the document.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <deque>
#include "PlayerRenderer.h"
#include "PlayerDecoder.h"
#include "PlayerPacing.h"

namespace {
using Texture=Microsoft::WRL::ComPtr<ID3D11Texture2D>;
// -1 stop, 0 empty, 1 compressed access unit, 2 repaint the last picture.
using Next=int (__stdcall*)(const uint8_t**,int*,int64_t*,int*,int64_t*,int*);
using Report=void (__stdcall*)(int,int,int,int,int,int);
int64_t nowUs(){
    static const double scale=[]{
        LARGE_INTEGER freq;QueryPerformanceFrequency(&freq);
        return 1000000./freq.QuadPart;
    }();
    LARGE_INTEGER counter;QueryPerformanceCounter(&counter);
    return int64_t(counter.QuadPart*scale);
}
struct Timer {
    HANDLE handle=CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
    ~Timer(){if(handle)CloseHandle(handle);}
    void wait(HANDLE event,int64_t us){
        if(us<=0)return;
        LARGE_INTEGER due;due.QuadPart=-10*us;
        if(handle&&SetWaitableTimer(handle,&due,0,nullptr,nullptr,FALSE)){
            HANDLE both[]={event,handle};
            if(WaitForMultipleObjects(2,both,FALSE,INFINITE)==WAIT_FAILED)throw E_HANDLE;
        }else WaitForSingleObject(event,DWORD((us+999)/1000));
    }
};
struct Stamp {int64_t pts,due;};
struct Picture {Texture pixels;int64_t due=0;};
void play(HWND window,int codec,int w,int h,HANDLE wake,Next take,Report report){
    PlayerRenderer renderer;
    renderer.open(window,w,h);
    PlayerDecoder decoder;
    decoder.open(renderer.device(),codec,w,h);
    PlayerPacing pacing;
    Timer timer;
    // No readback: at most eight queued NV12 surfaces and one for redraw.
    std::array<Picture,8> pool{};
    size_t head=0,count=0;
    Texture last;
    std::deque<Stamp> stamps;
    int decoded=0,shown=0,skipped=0,maxGap=0;
    int64_t reported=0,lastFlip=0,busy=0;
    int64_t drainUntil=0;
    unsigned draining=0;
    bool dirty=false,repaint=false;
    const uint8_t* src=nullptr;
    int length=0,key=0,slot=-1;
    int64_t pts=0,arrival=0;
    for(;;){
        bool progress=false;
        if(!src){
            int op=take(&src,&length,&pts,&key,&arrival,&slot);
            if(op<0)return;
            if(op==2){repaint=true;progress=true;}
            if(op!=1)src=nullptr;
            else if(!src||length<=0||length>4*1024*1024||pts<0||pts>9007199254740991LL)throw E_INVALIDARG;
        }
        if(src&&decoder.push(src,length,pts,key!=0)){
            if(stamps.size()>=20)throw E_FAIL;
            stamps.push_back({pts,pacing.schedule(pts,arrival)});
            src=nullptr;progress=true;
            report(slot,decoded,shown,skipped,pacing.delayMs(),0);
        }
        Texture texture;
        UINT slice=0;
        int64_t ts=0;
        while((src||progress)&&!stamps.empty()&&decoder.read(texture,slice,ts)){
            auto stamp=std::find_if(stamps.begin(),stamps.end(),[ts](auto s){return s.pts==ts;});
            if(stamp==stamps.end())throw E_FAIL;
            if(count==pool.size()){head=(head+1)%pool.size();--count;++skipped;}
            auto& pic=pool[(head+count)%pool.size()];
            // The ring moves on every flip. Borrow a free texture before
            // allocating another, so a steady two-picture queue stays small.
            if(!pic.pixels){
                for(size_t i=count+1;i<pool.size();++i){
                    auto& idle=pool[(head+i)%pool.size()].pixels;
                    if(idle){idle.Swap(pic.pixels);break;}
                }
            }
            pic.due=stamp->due;
            stamps.erase(stamp);
            renderer.convert(texture.Get(),slice,pic.pixels);
            texture.Reset();++count;++decoded;progress=dirty=true;
        }
        int64_t now=nowUs();
        // A repaired burst can contain many expired pictures. Decode their
        // references, then coalesce them below before waiting for VSync.
        // take() is nonblocking. Stop immediately on empty input, a future
        // picture or backpressure and bound the work even on a busy stream.
        if(progress&&!src&&count&&pool[(head+count-1)%pool.size()].due<now-2000){
            if(!draining)drainUntil=now+4000;
            if(++draining<pool.size()&&now<drainUntil){busy=0;continue;}
        }
        draining=0;
        // While resizing or showing controls, the next scheduled picture also
        // redraws the surface. Don't consume its VSync slot on the old one.
        if((count&&pool[head].due<=now+400)||(!count&&!src&&repaint&&last)){
            // Never block the window thread. Coalesce late frames only after
            // decoding them, so references for the next picture stay valid.
            auto signal=renderer.latency();
            if(signal&&WaitForSingleObject(signal,500)!=WAIT_OBJECT_0)throw E_FAIL;
            now=nowUs();
            const bool fresh=count&&pool[head].due<=now+400;
            if(fresh){
                while(count>1&&pool[(head+1)%pool.size()].due<=now+400){
                    ++skipped;--count;head=(head+1)%pool.size();
                }
                last.Swap(pool[head].pixels);--count;head=(head+1)%pool.size();
            }
            renderer.present(last.Get());repaint=false;
            if(fresh){
                now=nowUs();
                if(lastFlip)maxGap=std::max(maxGap,int(std::min<int64_t>(60000,(now-lastFlip+500)/1000)));
                lastFlip=now;++shown;dirty=true;
            }
        }
        if(dirty&&shown&&(!reported||now-reported>=250000||(!count&&!progress&&now-reported>=200000))){
            // Let a temporary burst shrink back down once playback settles.
            unsigned spare=0;
            for(size_t i=count;i<pool.size();++i){
                auto& idle=pool[(head+i)%pool.size()].pixels;
                if(idle&&++spare>1)idle.Reset();
            }
            report(-1,decoded,shown,skipped,pacing.delayMs(),maxGap);
            reported=now;dirty=false;maxGap=0;
        }
        if(progress){busy=0;continue;}
        if(src){
            if(!busy)busy=now;
            if(now-busy>900000)throw E_FAIL;
            timer.wait(wake,1200);
        }else if(count)timer.wait(wake,pool[head].due-now);
        else if(dirty&&shown)timer.wait(wake,reported+250000-now);
        else if(WaitForSingleObject(wake,INFINITE)==WAIT_FAILED)throw E_HANDLE;
    }
}
}
extern "C" __declspec(dllexport) HRESULT __stdcall PlayerRun(HWND hwnd,int codec,int w,int h,HANDLE wake,Next take,Report report) noexcept {
    if(!hwnd||!wake||!take||!report||(codec!=1&&codec!=2))return E_INVALIDARG;
    HRESULT hr=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(hr))return hr;
    hr=MFStartup(MF_VERSION,MFSTARTUP_FULL);
    if(SUCCEEDED(hr)){
        try{play(hwnd,codec,w,h,wake,take,report);hr=S_OK;}
        catch(HRESULT code){hr=code;}
        catch(...){hr=E_FAIL;}
        MFShutdown();
    }
    CoUninitialize();
    return hr;
}
