package org.json;

import java.util.HashMap;
import java.util.Map;

public class JSONObject {
    private final Map<String,Object> map=new HashMap<>();
    public JSONObject put(String k,Object v)throws JSONException{map.put(k,v);return this;}
    public Object opt(String k){return map.get(k);}
}
