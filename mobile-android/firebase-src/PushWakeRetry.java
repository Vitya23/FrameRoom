package app.frameroom.companion;

/** Time budget for one received hint. Both clocks must allow delivery.
 * A second check may never turn a missed call back into a live one. */
final class PushWakeRetry {
    static boolean transientError(String code){
        return code.matches("timeout|network|dns|http(408|500|502|503|504)");
    }
    static long deadline(String kind,long until,long now,long elapsed){
        return elapsed+Math.max(0,Math.min("call".equals(kind)?32000L:120000L,until-now));
    }
    static long budget(long until,long deadline,long now,long elapsed){
        return Math.min(5300L,Math.min(until-now,deadline-elapsed));
    }
}
