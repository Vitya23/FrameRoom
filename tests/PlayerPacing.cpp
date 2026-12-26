// Synthetic time only. No D3D device, window, network or screen capture.
#include "../src/PlayerPacing.h"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace {
constexpr int64_t base=820000000000LL, epoch=52000000000LL;
int64_t stamp(int i,int hz){return int64_t(i)*1000000/hz;}

void regular(int hz,int shake){
    PlayerPacing p;
    int64_t last=0,worst=0;
    for(int i=0;i<hz*12;++i){
        const int64_t pts=stamp(i,hz)+(i%2?shake:0);
        const int64_t arrival=epoch+pts+((i*119)%700);
        const int64_t due=p.schedule(base+pts,arrival);
        assert(due>=arrival&&due<=arrival+85000);
        if(i>hz*2)worst=(std::max)(worst,std::abs(due-last-stamp(1,hz)));
        last=due;
    }
    std::printf("%d fps, %d us alternating offset: max error %lld us, delay %d ms\n",
        hz,shake,static_cast<long long>(worst),p.delayMs());
    assert(worst<1000);
    assert(p.delayMs()>=16&&p.delayMs()<=28);
}
void batches(){
    PlayerPacing p;
    int64_t last=0,worst=0;
    int maxDelay=0;
    for(int i=0;i<1200;++i){
        const int64_t pts=stamp(i,60);
        const int64_t arrival=epoch+((i>=60&&i<600&&i%60<3)?stamp(i-i%60+3,60):pts);
        const int64_t due=p.schedule(base+pts,arrival);
        assert(due>=arrival&&due<=arrival+85000);
        if(i>=120&&i<600)worst=(std::max)(worst,std::abs(due-last-stamp(1,60)));
        if(i==600)assert(due>=arrival+50000);
        maxDelay=(std::max)(maxDelay,p.delayMs());
        last=due;
    }
    std::printf("50 ms bursts: peak delay %d ms, after recovery %d ms, max error after warmup %lld us\n",
        maxDelay,p.delayMs(),static_cast<long long>(worst));
    assert(maxDelay>=55&&maxDelay<=61&&worst<1000);
    assert(p.delayMs()<=18);
}
void continuity(){
    PlayerPacing p;
    int64_t t=0,due=0;
    for(int hz:{60,30,60,24,50}){
        int64_t maxLead=0;
        for(int i=0;i<hz*7;++i){
            t+=stamp(1,hz);
            const int64_t next=p.schedule(t,epoch+t);
            maxLead=(std::max)(maxLead,next-epoch-t);
            if(i>hz*5)assert(std::abs(next-due-stamp(1,hz))<1000);
            due=next;
        }
        std::printf("Switch to %d fps: worst lead %lld us\n",hz,static_cast<long long>(maxLead));
        assert(maxLead<34000);
    }
    const int64_t late=epoch+t+200000;
    assert(p.schedule(t+16667,late)<late);
    assert(p.delayMs()==85);
    for(int i=2;i<=12;i++){
        due=p.schedule(t+stamp(i,60),late);
        assert(due<=late+85000);
    }
    assert(p.schedule(t+1000000,epoch+t+1000000)==epoch+t+1016667);
    assert(p.delayMs()==17);
    assert(p.schedule(1000,epoch+t+1010000)==epoch+t+1026667);
    p.reset();assert(p.delayMs()==17);
    assert(p.schedule(base,epoch)==epoch+16667);
}
// Reproduce a 406 ms receive gap without a single missing sequence number.
// The first picture in the burst is already stale. The last few are fresh.
void receiveGap(int hz,int frames){
    PlayerPacing p;
    const int64_t gap=stamp(frames,hz),at=epoch+gap;
    int64_t due=0;
    for(int i=-hz;i<=0;++i)due=p.schedule(base+stamp(i,hz),epoch+stamp(i,hz));
    int stale=0,queued=0,duplicates=0;
    for(int i=1;i<=frames;++i){
        auto next=p.schedule(base+stamp(i,hz),at);
        assert(next>=due&&next<=at+85000);
        if(next<at)++stale;
        else {++queued;if(next==due)++duplicates;}
        due=next;
    }
    std::printf("%lld ms at %d fps: stale %d, queued %d, duplicate future deadlines %d\n",
        static_cast<long long>(gap/1000),hz,stale,queued,duplicates);
    assert(stale>0&&queued>0&&queued<=6&&duplicates==0);
    for(int i=1;i<hz;++i){
        const int64_t now=at+stamp(i,hz);
        const auto next=p.schedule(base+gap+stamp(i,hz),now);
        assert(next>=now+75000&&next<=now+85000);
        assert(std::abs(next-due-stamp(1,hz))<1000);
        due=next;
    }
}
void prolongedRecovery(){
    // 50 fps content, no incoming frames for 1557 ms, then 89 fps.
    PlayerPacing p;
    for(int i=-50;i<=0;++i)p.schedule(base+i*20000LL,epoch+i*20000LL);
    const int64_t gap=1557000;
    for(int i=1;i<=200;++i){
        const auto pts=base+i*20000LL;
        const auto at=epoch+(std::max)(int64_t(i)*20000,gap+stamp(i-1,89));
        const auto due=p.schedule(pts,at);
        // During catch-up even a long burst must stay on the original clock.
        if(i<155)assert(due<at);
        if(i>180)assert(due>=at+75000&&due<=at+85000);
    }
    // A lasting change with no catch-up must eventually get a buffer again.
    for(int i=201;i<=300;++i){
        const auto at=epoch+i*20000LL+350000;
        const auto due=p.schedule(base+i*20000LL,at);
        if(i>280)assert(due>=at+16000&&due<=at+85000);
    }
    std::puts("1557 ms outage, 89 fps catch-up and lasting change in transit time OK");
}
void randomJitter(){
    PlayerPacing p;
    std::vector<int64_t> errors;
    int64_t last=0,arrival=0;
    unsigned seed=47;
    auto sample=[&](int n){seed=1664525u*seed+1013904223u;return int(seed>>8)%n;};
    for(int i=0;i<60*180;++i){
        const int64_t pts=stamp(i,60)+sample(5000);
        const int extra=(i%48==3?36000:0)+sample(8000);
        arrival=(std::max)(epoch+pts+extra,arrival);
        const int64_t due=p.schedule(base+pts,arrival);
        assert(due>=last&&due<=arrival+85000);
        if(i>=120)errors.push_back(std::abs(due-last-stamp(1,60)));
        last=due;
    }
    std::sort(errors.begin(),errors.end());
    const int64_t p95=errors[errors.size()*95/100];
    std::printf("Random jitter: P95 deviation %lld us, max %lld us\n",
        static_cast<long long>(p95),static_cast<long long>(errors.back()));
    assert(p95<1500&&errors.back()<8000);
}
void clockSkew(){
    for(int ppm:{-500,500}){
        PlayerPacing p;
        for(int i=0;i<60*60*30;++i){
            const int64_t pts=stamp(i,60);
            const int64_t arrival=epoch+pts+pts*ppm/1000000;
            const int64_t due=p.schedule(base+pts,arrival);
            assert(due>=arrival+15000&&due<=arrival+18000);
        }
    }
}
}
int main(){
    for(int hz:{24,30,50,60,90,120})regular(hz,0);
    regular(60,11000);regular(60,-11000);
    batches();randomJitter();continuity();clockSkew();
    receiveGap(32,13);receiveGap(60,24);receiveGap(30,11);receiveGap(50,78);prolongedRecovery();
    std::puts("Bounded pacing, jumps, stalls, switch, idle, reset and clock drift OK.");
}
