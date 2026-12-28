package app.frameroom.companion;

/** Replay the Android events with synthetic handles and monotonic times. */
public final class AnswerGateTest {
    private static final String A="a".repeat(64),B="b".repeat(64);
    private static final long T=5_000_000L;

    private static void check(boolean condition,String scenario){
        if(!condition)throw new AssertionError(scenario);
    }
    private static AnswerGate pressed(){
        AnswerGate gate=new AnswerGate();
        gate.present(A);
        check(!gate.pending(A)&&!gate.sent(A)&&gate.taps()==0,"present is not a tap");
        check(!gate.ready(A,T-1,true,true,true,true),"opening an unlocked screen must not answer");
        check(gate.tap(A,T)&&gate.pending(A)&&gate.taps()==1&&gate.pressedAt()==T,"first tap");
        return gate;
    }
    private static void missingCallback(){
        AnswerGate gate=pressed();
        check(!gate.ready(A,T+10,true,true,false,true),"device still locked");
        check(!gate.ready(A,T+50,false,false,false,true),"keyguard covers the activity");
        // No onDismissSucceeded. The OS presents the same invitation again
        // and reports resume/focus separately, then updates keyguard state.
        gate.present(new String(A));
        check(gate.pending(A)&&gate.taps()==1&&gate.pressedAt()==T,"second presentation preserves the tap");
        check(!gate.ready(A,T+900,true,false,false,true),"resume only");
        check(!gate.ready(A,T+980,true,true,false,true),"focus before unlock");
        check(gate.ready(A,T+1400,true,true,true,true),"resume after unlock completes the original tap");
        check(!gate.pending(A)&&gate.sent(A)&&gate.taps()==1,"answered once without a second tap");
        gate.present(new String(A));
        check(gate.sent(A)&&!gate.ready(A,T+1450,true,true,true,true),"late dismissal callback cannot answer again");
        check(!gate.tap(A,T+1500)&&!gate.pending(A),"repeated answer intent after completion");
    }
    private static void prerequisites(){
        // Every combination except resumed + focused + unlocked must wait.
        for(int mask=0;mask<7;mask++){
            AnswerGate gate=pressed();
            check(!gate.ready(A,T+100,(mask&1)!=0,(mask&2)!=0,(mask&4)!=0,true),"premature answer mask "+mask);
            check(gate.pending(A)&&!gate.sent(A),"transient state consumed the tap mask "+mask);
            check(gate.ready(A,T+200,true,true,true,true),"valid retry mask "+mask);
        }
    }
    private static void replaced(){
        AnswerGate gate=pressed();
        gate.present(B);
        check(!gate.pending(A)&&!gate.pending(B)&&!gate.sent(B)&&gate.taps()==0,"new invitation starts clean");
        check(!gate.tap(A,T+1)&&gate.taps()==0,"stale intent cannot count as a tap");
        check(!gate.ready(B,T+2,true,true,true,true),"old tap cannot answer the replacement");
        check(gate.tap(B,T+3)&&gate.taps()==1&&gate.pressedAt()==T+3,"new tap belongs to replacement");
        gate.cancel(A);
        check(!gate.ready(A,T+4,true,true,true,true),"stale callback cannot answer");
        check(gate.pending(B)&&gate.ready(B,T+5,true,true,true,true),"stale cancel cannot revoke replacement");
        check(gate.sent(B)&&!gate.sent(A),"only replacement was answered");
    }
    private static void cancelled(){
        AnswerGate gate=pressed();
        gate.cancel(A);
        gate.present(new String(A));
        check(!gate.pending(A)&&!gate.ready(A,T+100,true,true,true,true)&&!gate.sent(A),"cancelled tap cannot resume");
        gate=pressed();
        check(!gate.ready(A,T+100,false,false,false,false),"caller ended while locked");
        check(!gate.pending(A)&&!gate.sent(A)&&!gate.ready(A,T+200,true,true,true,true),"inactive call cannot revive");
    }
    private static void interruptedUnlock(){
        AnswerGate gate=pressed();
        gate.retry(B);
        check(gate.pending(A),"stale dismissal cannot interrupt a newer call");
        gate.retry(A);
        gate.present(A);
        check(!gate.ready(A,T+2000,true,true,true,true),"no pickup after backing out of authentication");
        check(gate.tap(A,T+2100)&&gate.taps()==2,"authentication retry retains the attempt count");
        check(gate.ready(A,T+2300,true,true,true,true),"second explicit request allowed after backing out");
        gate.retry(A);
        check(gate.sent(A)&&!gate.ready(A,T+2500,true,true,true,true),"late error cannot rearm a sent answer");
    }
    private static void invalid(){
        AnswerGate gate=new AnswerGate();
        gate.present(null);
        check(!gate.tap(null,T)&&!gate.tap("",T)&&gate.taps()==0,"no current handle");
        gate.present(A);
        check(!gate.tap(A,-1)&&!gate.pending(A)&&gate.taps()==0,"negative tap time");
        check(gate.tap(A,0)&&gate.ready(A,0,true,true,true,true),"zero is a valid elapsed timestamp");
        gate=pressed();
        check(!gate.ready(A,T-1,true,true,true,true)&&!gate.pending(A),"clock rollback invalidates the tap");
        check(!gate.ready(A,T+1,true,true,true,true),"rollback must not postpone an answer");
    }
    private static void deadlines(){
        AnswerGate gate=pressed();
        check(gate.ready(A,T+31_999,true,true,true,true),"one millisecond before the deadline");
        gate=pressed();
        check(!gate.tap(A,T+31_999)&&gate.taps()==2&&gate.pressedAt()==T,"second tap is counted without extending time");
        check(!gate.ready(A,T+32_000,true,true,true,true),"exact deadline is too late");
        check(!gate.pending(A)&&!gate.sent(A),"expired tap cleared");
        gate=pressed();
        check(!gate.ready(A,T+32_001,false,false,false,true)&&!gate.pending(A),"expiry while locked clears the tap");
        check(!gate.ready(A,T+32_100,true,true,true,true),"late unlock must not revive expired tap");
    }
    public static void main(String[] args){
        missingCallback();
        interruptedUnlock();
        prerequisites();
        replaced();
        cancelled();
        invalid();
        deadlines();
        System.out.println("PASS AnswerGate single tap, lost unlock callback, focus, remount, replacement, cancellation and 32 s boundary");
    }
}
