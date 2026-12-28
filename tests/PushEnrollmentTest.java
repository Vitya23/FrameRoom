package app.frameroom.companion;

import app.frameroom.companion.PushEnrollment.Failure;
import java.util.ArrayList;
import java.util.List;

public final class PushEnrollmentTest {
    private static final class Trial implements PushEnrollment.Clock {
        long time=1_000_000;
        boolean active=true,cancelOnSleep,interruptOnSleep;
        final List<Long> sleeps=new ArrayList<>();
        final List<String> steps=new ArrayList<>();
        final PushEnrollment enrollment;
        Trial(long budget){
            enrollment=new PushEnrollment(this,budget,()->active,
                (stage,n)->steps.add(stage+"#"+n));
        }
        public long now(){return time;}
        public void sleep(long ms)throws InterruptedException{
            sleeps.add(ms);
            if(interruptOnSleep)throw new InterruptedException();
            time+=ms;
            if(cancelOnSleep)active=false;
        }
    }
    private interface Action {void perform()throws Failure;}
    private static void expect(String code,Action action){
        try{action.perform();}
        catch(Failure e){
            if(code.equals(e.code))return;
            throw new AssertionError("expected "+code+" but received "+e.code,e);
        }
        throw new AssertionError("expected failure "+code);
    }
    private static void stages()throws Failure{
        Trial t=new Trial(20_000);
        List<Long> budgets=new ArrayList<>();
        String installation=t.enrollment.run("installation",3,left->{
            budgets.add(left);t.time+=100;
            if(budgets.size()<3)throw new Failure("installation");
            return "installed";
        });
        String token=t.enrollment.run("token",3,left->{
            budgets.add(left);t.time+=200;
            if(budgets.size()<6)throw new Failure("fcm");
            return "issued";
        });
        assert installation.equals("installed")&&token.equals("issued");
        assert t.steps.equals(List.of("installation#1","installation#2","installation#3",
            "token#1","token#2","token#3")):t.steps;
        assert t.sleeps.equals(List.of(1200L,3500L,1200L,3500L)):t.sleeps;
        assert budgets.equals(List.of(20000L,18700L,15100L,15000L,13600L,9900L)):budgets;
        for(String stage:List.of("installation","token")){
            Trial failed=new Trial(60_000);
            expect("network",()->failed.enrollment.run(stage,3,left->{throw new Failure("network");}));
            assert failed.steps.size()==3&&failed.sleeps.size()==2:failed.steps;
        }
        System.out.println("PASS installation and token each stop at three attempts and share a deadline");
    }
    private static void permanent(){
        for(String code:List.of("tls","throttled","http403","http429","config","fcmAuth")){
            Trial t=new Trial(60_000);
            String stage=code.startsWith("http")||code.equals("tls")?"bind":"token";
            expect(code,()->t.enrollment.run(stage,3,left->{throw new Failure(code);}));
            assert t.steps.size()==1&&t.sleeps.isEmpty():code+" was retried";
        }
        System.out.println("PASS no retry for tls, throttled, http403, http429, config or fcmAuth");
    }
    private static void deadline()throws Failure{
        Trial expired=new Trial(5000);
        expired.time+=5000;
        expect("timeout",()->expired.enrollment.run("installation",3,left->"unexpected"));
        assert expired.steps.isEmpty();
        for(int delay:List.of(1000,1001)){
            Trial late=new Trial(1000);
            expect("timeout",()->late.enrollment.run("token",3,left->{late.time+=delay;return "late";}));
            assert late.steps.size()==1&&late.sleeps.isEmpty();
        }
        Trial shortBudget=new Trial(2199);
        expect("dns",()->shortBudget.enrollment.run("bind",2,left->{throw new Failure("dns");}));
        assert shortBudget.sleeps.isEmpty();
        Trial exact=new Trial(2200);
        int result=exact.enrollment.run("bind",2,left->{
            if(exact.steps.size()==1)throw new Failure("http503");
            assert left==1000;
            exact.time+=999;
            return 1;
        });
        assert result==1&&exact.sleeps.equals(List.of(1200L));
        System.out.println("PASS expired budget, late success and exact minimum time for another attempt");
    }
    private static void cancellation(){
        Trial before=new Trial(20_000);
        before.active=false;
        expect("disabled",()->before.enrollment.run("installation",3,left->"unexpected"));
        assert before.steps.isEmpty();
        Trial waiting=new Trial(20_000);
        waiting.cancelOnSleep=true;
        expect("disabled",()->waiting.enrollment.run("token",3,left->{throw new Failure("timeout");}));
        assert waiting.steps.size()==1&&waiting.sleeps.equals(List.of(1200L));
        Trial inFlight=new Trial(20_000);
        expect("disabled",()->inFlight.enrollment.run("bind",2,left->{inFlight.active=false;return "late";}));
        assert inFlight.steps.size()==1&&inFlight.sleeps.isEmpty();
        System.out.println("PASS cancellation before a request, during backoff and before accepting a reply");
    }
    private static void bindRetry()throws Failure{
        Trial t=new Trial(12_000);
        List<Object> received=new ArrayList<>();
        // Model a committed bind whose first response was lost. The request
        // owns one synthetic enrollment object throughout its retries.
        Object result=t.enrollment.run("bind",2,new PushEnrollment.Request<Object>(){
            final Object envelope=new Object();
            public Object perform(long remaining)throws Failure{
                received.add(envelope);
                if(received.size()==1){t.time+=2000;throw new Failure("timeout");}
                assert remaining==8800;
                return envelope;
            }
        });
        assert t.steps.equals(List.of("bind#1","bind#2")):t.steps;
        assert received.size()==2&&received.get(0)==received.get(1)&&received.get(1)==result;
        System.out.println("PASS lost bind reply reuses the same request object");
    }
    private static void slowInstall()throws Failure{
        Trial t=new Trial(135_000);
        t.enrollment.run("installation",3,remaining->{
            assert remaining==135_000;
            t.time+=74_000;return true;
        });
        String issued=t.enrollment.run("token",3,remaining->{
            assert remaining==61_000;
            t.time+=1_500;return "issued";
        });
        assert issued.equals("issued")&&t.sleeps.isEmpty();
        assert t.steps.equals(List.of("installation#1","token#1"));
        System.out.println("PASS late installation after 74 s still completes token registration on the original attempt");
    }
    private static void interrupted(){
        for(boolean duringSleep:List.of(false,true)){
            Trial t=new Trial(20_000);
            t.interruptOnSleep=duringSleep;
            expect("disabled",()->t.enrollment.run("token",3,left->{
                if(duringSleep)throw new Failure("network");
                throw new InterruptedException();
            }));
            boolean restored=Thread.interrupted(); // clear before the next case
            assert restored:"interrupt status lost";
            assert t.steps.size()==1&&t.sleeps.size()==(duringSleep?1:0);
        }
        System.out.println("PASS interrupted request or sleep raises disabled and restores the interrupt flag");
    }
    public static void main(String[] args)throws Failure{
        if(!PushEnrollmentTest.class.desiredAssertionStatus())throw new AssertionError("Run with -ea");
        stages();permanent();deadline();cancellation();bindRetry();interrupted();slowInstall();
    }
}
