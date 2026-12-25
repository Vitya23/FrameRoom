// Optional end-to-end discovery check against the current PC's real pairing list.
// Only count matches. Do not print names or addresses, connect or start a stream.
using System;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Collections.Generic;

internal static class CheckPhoneDiscovery {
    public static int Main(string[] args){
        var asm=Assembly.LoadFrom("dist\\FrameRoom.exe");
        const BindingFlags flags=BindingFlags.Static|BindingFlags.NonPublic;
        var phone=asm.GetType("PhoneHost");
        var serializer=new JavaScriptSerializer();
        var networks=serializer.Deserialize<Dictionary<string,object>[]>(Encoding.UTF8.GetString(
            (byte[])phone.GetMethod("Options",flags).Invoke(null,null)));
        if(networks.Length==0){Console.WriteLine("No LAN");return 1;}
        Func<bool> alive=()=>true;
        var key="discover-"+networks[0]["address"];
        if(args.Length==1&&args[0]=="--remember")key+="-"+Console.ReadLine();
        byte[] data=(byte[])phone.GetMethod("AndroidAction",flags).Invoke(null,
            new object[]{key,alive});
        var result=serializer.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(data));
        var state=(string)result["status"];
        Console.WriteLine("FrameRoom discovery: "+state);
        if(state=="found"){
            var expected=Environment.GetEnvironmentVariable("FR_EXPECTED_ENDPOINT");
            if(!string.IsNullOrEmpty(expected)){
                var addresses=(System.Collections.ArrayList)result["devices"];
                Console.WriteLine("Matches user-provided endpoint: "+addresses.Contains(expected));
            }
            Console.WriteLine("Saved address: "+result["saved"]);
        }
        return state=="found"||state=="missing"||state=="unpaired"?0:1;
    }
}
