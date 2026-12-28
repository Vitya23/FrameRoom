package app.frameroom.companion;

/** In-memory state for one verified tap. Only durations and fixed codes reach
 * dumpsys. Never expose the delivery nonce, profile or contents. */
final class PushHandoff {
    private String delivery="",stage="none",reason="none",web="none",app="none";
    String host="none";
    private long wall,deadline,shown=-1,tapped=-1,sent=-1,taken=-1;

    void start(String nonce,long until,long elapsedDeadline,long onShow,long onTap){
        delivery=nonce;stage="waiting";reason=host=web=app="none";
        wall=until;deadline=elapsedDeadline;
        shown=onShow;tapped=onTap;sent=taken=-1;
    }
    long left(long now,long elapsed){
        return Math.max(0,Math.min(wall-now,deadline-elapsed));
    }
    String expired(long now,long elapsed){
        if(now>=wall)return elapsed>=deadline?"both":"wall";
        return elapsed>=deadline?"elapsed":null;
    }
    void posted(long remaining){
        if(sent<0)sent=remaining;
        stage="sent";
    }
    void finish(String result,String why,long now,long elapsed){
        stage=result;reason=why;
        if("taken".equals(result)||"claimed".equals(result))taken=left(now,elapsed);
        else delivery="";
    }
    // Web reports are purely diagnostic, never evidence of consent.
    void report(String nonce,String layer,String value){
        if(delivery.isEmpty()||!delivery.equals(nonce)||value.length()>16)return;
        if("web".equals(layer)&&value.matches("invalid|profile|expired|background|hidden|blur|queued|taken|cancel"))web=value;
        if("app".equals(layer)&&value.matches("ready|profile|friend|waiting|dialling|signalled|ring|accepted|mismatch|busy|late|cancel"))app=value;
    }
    String status(long now,long elapsed){
        return " open="+stage+" why="+reason+" host="+host+" web="+web+" app="+app+
            " showMs="+shown+" tapMs="+tapped+" sendMs="+sent+" takeMs="+taken+" leftMs="+left(now,elapsed);
    }
}
