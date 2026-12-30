// No application process, normal profile or OS notifications. Exercise the
// actual secondary WebViews in invisible windows with synthetic identities.
using System;
using System.IO;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static partial class DesktopWindow {
    static readonly string folder=AppDomain.CurrentDomain.BaseDirectory;
    static void Check(bool ok,string reason){if(!ok)throw new Exception(reason);}
    static void Geometry(){
        var screen=new Rectangle(-1920,0,1920,1080);
        Check(FullscreenSurface(screen,screen,false,"Game")&&!FullscreenSurface(screen,screen,true,"Editor")&&
            !FullscreenSurface(screen,screen,false,"WorkerW")&&!FullscreenSurface(screen,screen,false,"Progman")&&
            !FullscreenSurface(new Rectangle(-1920,0,1920,1020),screen,false,"Editor"),"fullscreen policy");
        foreach(var area in new[]{new Rectangle(0,0,1366,728),new Rectangle(-1920,-200,1920,1030),new Rectangle(80,20,360,286)})
        foreach(var scale in new[]{1f,1.25f,1.5f,2f}){
            var call=AlertBounds(area,scale,true,92);
            var chat=AlertBounds(area,scale,false,132);
            Check(area.Contains(call)&&area.Contains(chat),"outside work area");
            Check(Math.Abs(call.Left+call.Width/2-area.Left-area.Width/2)<=1&&
                Math.Abs(call.Top+call.Height/2-area.Top-area.Height/2)<=1,"call not centered");
            Check(area.Right-chat.Right<=16*scale&&area.Bottom-chat.Bottom<=16*scale,"message not bottom right");
            foreach(var corner in new[]{"tl","tr","bl","br"}){
                chat=AlertBounds(area,scale,false,94,true,corner);
                Check(area.Contains(chat)&&(corner[0]=='t'?chat.Top-area.Top:area.Bottom-chat.Bottom)<=16*scale&&
                    (corner[1]=='l'?chat.Left-area.Left:area.Right-chat.Right)<=16*scale,"custom corner outside area");
            }
        }
    }
    static PanelState Sample(bool preview,int life){
        long now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return new PanelState(new JavaScriptSerializer().Serialize(new {
            revision=Guid.NewGuid().ToString(),ready=true,notice=true,ring=true,ringUntil=now+life,
            name=preview?"Марина":"",caller=preview?"Александр":"",withMic=true,
            noticeAt=now,noticeUntil=now+life,label="Новое личное сообщение",noticeCount=preview?2:1,
            noticeLines=preview?1:0,body=preview?"Привет! Созвонимся сегодня вечером?":""
        }));
    }
    static async Task Draw(SmallPanel panel,PanelState state,bool ring,string file){
        var area=Screen.PrimaryScreen.WorkingArea;
        panel.PaintState(state,area,false,false,ring,!ring);
        for(int n=0;n<200&&!panel.Visible&&!panel.IsDisposed;n++)await Task.Delay(50);
        Check(!panel.IsDisposed&&panel.Visible,"panel did not initialize: "+file);
        var browser=((WebView2)panel.Controls[0]).CoreWebView2;
        Check(browser.Source=="about:blank"&&!browser.Settings.AreHostObjectsAllowed,"isolated panel origin");
        for(int n=0;n<50;n++){
            if(await browser.ExecuteScriptAsync("current?.state?.revision==='"+state.Text("revision")+"'")== "true")break;
            await Task.Delay(30);
        }
        await Task.Delay(320);
        string id=ring?"incoming":"notice";
        Check(await browser.ExecuteScriptAsync("!by('"+id+"').hidden&&current.state.revision==='"+state.Text("revision")+
            "'&&by('"+id+"').scrollHeight<=innerHeight+1&&document.body.scrollWidth<=innerWidth+1")=="true","stale or clipped card: "+file);
        using(var output=File.Create(Path.Combine(folder,file+".png")))
            await browser.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,output);
    }
    static async Task CheckEntrance(SmallPanel panel){
        panel.Conceal();
        var state=Sample(true,8000);
        var area=Screen.PrimaryScreen.WorkingArea;
        panel.PaintState(state,area,false,false,false,true);
        Check(panel.RevealProgress==0,"visible before first paint");
        var browser=((WebView2)panel.Controls[0]).CoreWebView2;
        bool reduce=await browser.ExecuteScriptAsync("matchMedia('(prefers-reduced-motion: reduce)').matches")=="true";
        double previous=0;
        int steps=0;
        for(int n=0;n<180&&previous<1;n++){
            await Task.Delay(12);
            double next=panel.RevealProgress;
            Check(next>=previous&&next<=1,"entrance jumped backwards");
            if(next>previous&&next<1)steps++;
            if(steps==2)panel.PaintState(state,area,false,false,false,true);
            previous=next;
        }
        Check(previous==1&&(reduce||steps>=3),"abrupt entrance");
        panel.PaintState(state,area,false,false,false,true);
        Check(panel.RevealProgress==1,"second entrance on unchanged notification");
        string updatedId=Guid.NewGuid().ToString();
        var update=new PanelState(new JavaScriptSerializer().Serialize(new {
            revision=updatedId,slot=state.Text("revision"),notice=true,noticeUntil=state.Until(false),name="Другое сообщение"
        }));
        panel.PaintState(update,area,false,false,false,true);
        Check(panel.RevealProgress==1&&panel.Stamp==updatedId,"burst replays animation or keeps old action");
        int y=panel.Top,positions=0;
        panel.PaintState(update,area,false,false,false,true,96);
        for(int i=0;i<80&&panel.Moving;i++){
            await Task.Delay(12);
            Check(panel.Top<=y,"moving backwards");
            if(panel.Top<y)positions++;
            y=panel.Top;
        }
        Check(!panel.Moving&&(reduce||positions>=3),"stack jumped");
        panel.Dismiss();int exitSteps=0;previous=panel.RevealProgress;
        Check(panel.Stamp==null,"departing controls still active");
        for(int i=0;i<80&&panel.Visible;i++){
            await Task.Delay(12);
            Check(previous>=panel.RevealProgress,"reversed exit");
            if(previous>panel.RevealProgress)exitSteps++;
            previous=panel.RevealProgress;
        }
        Check(!panel.Visible&&(reduce||exitSteps>=3),"abrupt exit");
        Console.WriteLine("PASS stack shift "+positions+" steps, exit "+exitSteps+" steps, actions revoked immediately");
        panel.PaintState(Sample(false,2000),area,false,false,false,true);
        Check(panel.RevealProgress==0,"old image on reshow");
        panel.Conceal();
        await Task.Delay(350);Check(!panel.Visible,"delayed paint reopened window");
        Console.WriteLine("PASS first-frame gate, "+steps+" intermediate opacity steps, no replay on update or stale frame");
    }
    static async Task Replay(SmallPanel panel,bool ring){
        var path=Environment.GetEnvironmentVariable("FR_CARD_SHOTS");
        if(String.IsNullOrEmpty(path))return;
        string card=ring?"call":"message";
        var json=new JavaScriptSerializer{MaxJsonLength=8192,RecursionLimit=4};
        var data=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(path,card+".json")));
        var other=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(path,"alternate.json")));
        var browser=((WebView2)panel.Controls[0]).CoreWebView2;
        foreach(var variant in new[]{"themed","alternate","compact","long"}){
            data["revision"]=Guid.NewGuid().ToString();
            data[ring?"ringUntil":"noticeUntil"]=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+12000;
            if(variant=="alternate"){data["theme"]=other["theme"];data["light"]=other["light"];}
            if(variant=="compact"){data["tight"]=true;data["tone"]="sea";data["still"]=true;data["corner"]="bl";}
            if(variant=="long"){
                data["caller"]=data["name"]="Александра "+new String('Я',52);
                data["body"]="<b>Текст</b> "+new String('Ж',138);
                data["noticeCount"]=103;data["noticeLines"]=2;data["withMic"]=false;
            }
            await Draw(panel,new PanelState(json.Serialize(data)),ring,variant+"-"+card);
            var accent=((Dictionary<string,object>)data["theme"])["accent"];
            Check(await browser.ExecuteScriptAsync("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()==='"+accent+"'")=="true","palette mismatch");
            if(variant=="compact")Check(await browser.ExecuteScriptAsync("document.getAnimations().length===0")=="true","motion preference");
            if(!ring&&variant=="long")Check(await browser.ExecuteScriptAsync("!by('body').children.length&&by('count').textContent==='99+'")=="true","plain text and count");
        }
    }
    static async Task ReplayStack(CoreWebView2Environment env,SmallPanel first,SmallPanel second){
        var folderName=Environment.GetEnvironmentVariable("FR_CARD_SHOTS");
        if(String.IsNullOrEmpty(folderName)||!File.Exists(Path.Combine(folderName,"pair.json")))return;
        var json=new JavaScriptSerializer{MaxJsonLength=8192,RecursionLimit=4};
        var data=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(folderName,"pair.json")));
        var sibling=(Dictionary<string,object>)((System.Collections.IList)data["more"])[0];
        long until=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+10000;
        data["noticeUntil"]=sibling["noticeUntil"]=until;
        var third=new Dictionary<string,object>(sibling);
        third["name"]="Третий";third["nid"]=Guid.NewGuid().ToString();third["noticeAvatar"]="";third["body"]="Новый участник";
        data["more"]=new object[]{sibling,third,third};
        var state=new PanelState(json.Serialize(data));
        var cards=state.Cards();
        Check(cards.Count==3&&cards[0].Flag("editing")&&cards[1].Flag("canReply"),"stack shape");
        Check(!cards[0].Render(false,false,false,true).Contains("Пока печатаю")&&!cards[1].Render(false,false,false,true).Contains("Второе действие"),"stack disclosure");
        Check(SmallPanel.CardCommand(cards[0],"reply:Ответ: проверка")&&!SmallPanel.CardCommand(cards[1],"reply:чужой")&&
            !SmallPanel.CardCommand(cards[0],"reply:"+new String('a',501))&&!SmallPanel.CardCommand(cards[0],"answer")&&
            !SmallPanel.CardCommand(cards[0],"reply:test\nread"),"invalid input guard");
        var work=Screen.PrimaryScreen.WorkingArea;
        await Draw(first,cards[0],false,"reply");
        var web=((WebView2)first.Controls[0]).CoreWebView2;
        Check(await web.ExecuteScriptAsync("!by('composeQuick').hidden&&!by('quickText').disabled")=="true","editor unavailable");
        await web.ExecuteScriptAsync("by('quickText').value='В ответ на первое'");
        using(var thirdPanel=new SmallPanel(env,true,(a,b)=>{}){Opacity=0}){
            second.PaintState(cards[1],work,false,false,false,true,first.Height+10);
            thirdPanel.PaintState(cards[2],work,false,false,false,true,first.Height+second.Height+20);
            for(int n=0;n<100&&!thirdPanel.Visible;n++)await Task.Delay(50);
            Check(first.Visible&&second.Visible&&thirdPanel.Visible&&!first.Bounds.IntersectsWith(second.Bounds)&&
                !second.Bounds.IntersectsWith(thirdPanel.Bounds)&&!first.Bounds.IntersectsWith(thirdPanel.Bounds),"overlapping stack");
            Check(await web.ExecuteScriptAsync("by('quickText').value==='В ответ на первое'")=="true","draft changed");
        }
        await Draw(first,cards[1],false,"read-snooze");
        Check(await web.ExecuteScriptAsync("by('quickText').value===''&&by('composeQuick').hidden")=="true","stale reply text");
        var file=Path.Combine(folderName,"photo.json");
        if(File.Exists(file)){
            var photo=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(file));
            photo["noticeUntil"]=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+3500;
            await Draw(first,new PanelState(json.Serialize(photo)).Cards()[0],false,"photo");
            Check(await web.ExecuteScriptAsync("!!document.querySelector('.ncThumb')?.naturalWidth")=="true","thumbnail did not load");
        }
        var missed=Path.Combine(folderName,"missed.json");
        if(File.Exists(missed)){
            var model=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(missed));
            model["noticeUntil"]=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+3500;
            var card=new PanelState(json.Serialize(model)).Cards()[0];
            await Draw(first,card,false,"missed");
            Check(SmallPanel.CardCommand(card,"redial")&&!SmallPanel.CardCommand(card,"reply:X"),"missed-call permissions");
        }
        Console.WriteLine("PASS real card states, three isolated windows, inline editor, size and revision guards");
    }
    static async Task Test(){
        Geometry();
        var args="--disable-background-networking --disable-component-update --disable-sync --no-first-run --host-resolver-rules=\"MAP * ~NOTFOUND\" --proxy-server=127.0.0.1:0 --mute-audio";
        var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(folder,"fixture-"+Guid.NewGuid().ToString("N")),
            new CoreWebView2EnvironmentOptions(args));
        string action="";
        Action<string,string> receive=(revision,key)=>action=revision+":"+key;
        using(var ring=new SmallPanel(env,true,receive){Opacity=0})
        using(var message=new SmallPanel(env,true,receive){Opacity=0}){
            var first=Sample(true,12000);
            Check(!first.Render(false,false,true,false).Contains("Марина")&&!first.Render(false,false,false,true).Contains("Александр"),"cross-card disclosure");
            await Draw(message,first,false,"message");
            await Draw(ring,first,true,"call");
            Check(message.Visible&&ring.Visible&&message.TopMost&&ring.TopMost,"simultaneous notifications");
            var browser=((WebView2)ring.Controls[0]).CoreWebView2;
            await browser.ExecuteScriptAsync("chrome.webview.postMessage('old:answer');chrome.webview.postMessage(current.state.revision+':open')");
            await Task.Delay(80);Check(action=="","stale action accepted");
            await browser.ExecuteScriptAsync("chrome.webview.postMessage(current.state.revision+':decline')");
            await Task.Delay(130);Check(action==first.Text("revision")+":decline","decline did not reach native host");
            await CheckEntrance(message);
            await Replay(message,false);await Replay(ring,true);
            await ReplayStack(env,message,ring);
            await Draw(message,Sample(false,1200),false,"private-message");
            await Draw(ring,Sample(false,1200),true,"private-call");
            Check(await browser.ExecuteScriptAsync("!by('caller').querySelector('img')&&!by('who').textContent.includes('Александра')")=="true","old preview visible");
            await Task.Delay(1350);
            Check(!ring.Visible&&!message.Visible,"native expiry failed");
            ring.PaintState(Sample(false,-1),Screen.PrimaryScreen.WorkingArea,false,false,true,false);
            Check(!ring.Visible,"expired ring returned");
        }
        Console.WriteLine("PASS per-monitor placement, live WebView2 cards, privacy, click validation and expiry");
    }
    [STAThread] static int Main(){
        Application.EnableVisualStyles();
        int result=1;
        EventHandler start=null;
        start=async delegate{
            Application.Idle-=start;
            try{await Test();result=0;}
            catch(Exception e){Console.Error.WriteLine(e);}
            finally{Application.ExitThread();}
        };
        using(var timeout=new Timer{Interval=48000}){
            timeout.Tick+=delegate{Console.Error.WriteLine("Timeout");Application.ExitThread();};
            timeout.Start();Application.Idle+=start;Application.Run();
        }
        return result;
    }
}
