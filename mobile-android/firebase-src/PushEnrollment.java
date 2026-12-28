package app.frameroom.companion;

import java.util.function.BooleanSupplier;
import java.util.function.BiConsumer;
import java.util.concurrent.TimeUnit;

/** Bounded foreground enrollment. Only fixed codes cross the status bridge. */
final class PushEnrollment {
    static final class Failure extends Exception {
        final String code;
        Failure(String code){super(code);this.code=code;}
    }
    interface Request<T>{ T perform(long remainingMs) throws Failure,InterruptedException; }
    interface Clock {
        long now();
        void sleep(long ms) throws InterruptedException;
    }
    static final Clock REAL=new Clock(){
        public long now(){return TimeUnit.NANOSECONDS.toMillis(System.nanoTime());}
        public void sleep(long ms)throws InterruptedException{Thread.sleep(ms);}
    };
    private final Clock clock;
    private final BooleanSupplier active;
    private final BiConsumer<String,Integer> status;
    private final long deadline;
    PushEnrollment(Clock clock,long budget,BooleanSupplier active,BiConsumer<String,Integer> status){
        this.clock=clock;
        this.active=active;
        this.status=status;
        deadline=clock.now()+budget;
    }
    private long remaining()throws Failure{
        if(!active.getAsBoolean())throw new Failure("disabled");
        long left=deadline-clock.now();
        if(left<=0)throw new Failure("timeout");
        return left;
    }
    <T> T run(String phase,int limit,Request<T> request)throws Failure{
        try{
            for(int n=1;;n++){
                long left=remaining();
                status.accept(phase,n);
                try{
                    T result=request.perform(left);
                    remaining();
                    return result;
                }catch(Failure failure){
                    long pause=n==1?1200L:3500L;
                    if(n>=limit||!failure.code.matches("dns|network|timeout|installation|fcm|http(408|425|500|502|503|504)")||
                        remaining()<pause+1000L)throw failure;
                    clock.sleep(pause);
                }
            }
        }catch(InterruptedException stop){
            Thread.currentThread().interrupt();
            throw new Failure("disabled");
        }
    }
}
