#pragma once

#include <algorithm>
#include <cstdint>
#include <cstdlib>

// One instance per video timeline, owned by the player worker. PTS and QPC
// have unrelated origins. Compute presentation deadlines before decode so
// bursts of decoder output cannot change the predicted presentation times.
class PlayerPacing {
    static constexpr int64_t floorUs=16667, ceilingUs=85000;
    static constexpr unsigned window=8;
    int64_t deltas[window]{},sum=0;
    unsigned count=0,cursor=0;
    int64_t lastPts=0,lastArrival=0,media=0,path=0,due=0;
    int64_t budget=floorUs,hold=0,lateFor=0,lateTransit=0;
    bool started=false;

    // Integrate a short rolling cadence estimate instead of snapping PTS to
    // 60 Hz. This also accepts 24/30, fractional rates and variable capture.
    int64_t advance(int64_t pts,int64_t dt){
        // Two consistent intervals at a different speed indicate a mode
        // change. Do not interpret the old period as network congestion.
        if(count>=4){
            const int64_t previous=deltas[(cursor+window-1)%window];
            const int64_t average=sum/count;
            if(std::abs(previous-dt)<dt/10&&std::abs(average-dt)>average/4){
                count=cursor=0;sum=0;
                media=pts-dt;
            }
        }
        if(count==window)sum-=deltas[cursor];
        else ++count;
        deltas[cursor]=dt;
        sum+=dt;
        cursor=(cursor+1)%window;
        const int64_t step=(sum+count/2)/count;
        // Correct the phase gently. A delayed capture followed by an early
        // one must not turn into a long/short pair on the display.
        const int64_t error=pts-media-step;
        return step+std::clamp(error/8,-step/32,step/32);
    }
public:
    void reset(){*this=PlayerPacing{};}
    int delayMs() const{
        return int((std::clamp(due-media-path,floorUs,ceilingUs)+500)/1000);
    }
    int64_t schedule(int64_t ptsUs,int64_t arrivalUs){
        const int64_t dt=ptsUs-lastPts,elapsed=arrivalUs-lastArrival;
        // A pause in arrivals alone does not reset a continuous source clock.
        // A repaired burst may contain hundreds of ms of old pictures. Keep
        // their deadlines in the past instead of queuing them as fresh frames.
        if(!started||dt<=1||dt>100000||elapsed<0||elapsed>2000000){
            reset();started=true;
            lastPts=media=ptsUs;lastArrival=arrivalUs;
            path=arrivalUs-media;
            return due=arrivalUs+floorUs;
        }
        lastPts=ptsUs;lastArrival=arrivalUs;
        const int64_t step=advance(ptsUs,dt);
        media+=step;

        // Track the lower envelope of transit time, with slow upward drift
        // for clock skew or a path change. Keep 10 ms of room for decoding.
        const int64_t transit=arrivalUs-media;
        path=(std::min)(transit,path+elapsed/250);
        // A lasting path change is different from a backlog. Count only
        // time spent receiving late frames, never the original outage.
        if(transit-path>ceilingUs){
            if(!lateFor||elapsed>=100000||lateTransit-transit>50000){
                lateFor=1;lateTransit=transit;
            }else lateFor+=elapsed;
            if(lateFor>=500000){
                path=transit;
                lateFor=0;
            }
        }else lateFor=0;
        const int64_t jitter=transit-path;
        const int64_t wanted=std::clamp(jitter+10000,floorUs,ceilingUs);
        if(wanted>=budget){
            budget=wanted;
            hold=1000000;
        }else{
            hold=(std::max)(int64_t(0),hold-elapsed);
            if(!hold)budget=(std::max)(wanted,budget-elapsed/125);
        }

        // Slew toward the new budget, avoiding a second stutter when the
        // network catches up. For real underruns take the unavoidable wait
        // immediately. A stale burst can have deadlines in the past: render
        // only its newest due picture, never delay the stream to drain it.
        const int64_t origin=media+path;
        const int64_t nominal=due+step;
        const int64_t correction=std::clamp(origin+budget-nominal,-step/25,step/12);
        const int64_t next=(std::max)(nominal+correction,arrivalUs+4000);
        due=(std::max)(due,(std::min)(next,origin+ceilingUs));
        return due;
    }
};
