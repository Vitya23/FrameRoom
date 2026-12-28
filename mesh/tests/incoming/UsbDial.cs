using System;
using System.Collections.Concurrent;
using System.Text.RegularExpressions;

// Compiled with FRAMEROOM_DIAL_TEST (only IPv4 loopback). Never echo the ticket.
internal static class UsbDial {
    static readonly BlockingCollection<string> events=new BlockingCollection<string>();
    static string Field(object e,string name){
        var p=e.GetType().GetProperty(name);
        return p!=null?p.GetValue(e,null) as string:null;
    }
    static void Post(ConnectDial sender,object e,bool last){
        string type=Field(e,"type");
        if(type=="open")events.Add("open");
        if(type=="closed")events.Add("closed:"+Field(e,"reason"));
        if(type=="data")events.Add(Field(e,"data"));
    }
    static void Expect(string text){
        string actual;
        if(!events.TryTake(out actual,10000))throw new Exception("timeout");
        if(actual!=text)throw new Exception(actual.StartsWith("closed:")?actual:"unexpected event");
    }
    static int Main(){
        var ticket=Console.ReadLine();
        if(ticket==null||!Regex.IsMatch(ticket,@"\AFRM1\|127\.0\.0\.1\|[1-9][0-9]{0,4}\|[0-9a-f]{64}\|[0-9a-f]{64}\z"))return 1;
        try{
            using(var dial=new ConnectDial("1234abcd",Post)){
                dial.Start(ticket);
                Expect("open");
                for(int i=0;i<=32;i++){
                    string frame=i==32?new string('z',32768):"probe_"+i;
                    dial.Send(frame);
                    Expect(frame);
                }
                dial.Send("END");
                Expect("closed:closed");
                Console.WriteLine("PASS Windows TLS and 33 echoed records including 32768 bytes");
            }
            return 0;
        }catch(Exception err){
            Console.WriteLine(Regex.IsMatch(err.Message,@"\A(?:closed:[a-z]+|timeout|unexpected event)\z")?"FAIL "+err.Message:"FAIL Windows validation");
            return 1;
        }
    }
}
