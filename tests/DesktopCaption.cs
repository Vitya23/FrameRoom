// Test the real WinForms shell without the tray, application server or WebView.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static partial class DesktopWindow {
    sealed partial class Shell {
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int index);
        [DllImport("user32.dll")] static extern IntPtr GetSystemMenu(IntPtr h,bool reset);
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attribute,[Out]int[] data,int size);
        const int WsCaption=0xc00000, FrameControls=0xf0000;
        protected override bool ShowWithoutActivation { get{return true;} }
        internal Shell(){
            ShowInTaskbar=false;Opacity=0;
            Text="FrameRoom";
            StartPosition=FormStartPosition.Manual;
            Bounds=new Rectangle(50,40,900,620);
        }
        static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
        int Hit(int x,int y){
            var pos=new IntPtr(((Top+y)<<16)|((Left+x)&65535));
            return SendMessage(Handle,0x84,IntPtr.Zero,pos).ToInt32();
        }
        void Pref(bool standard){
            DeskMessage("frameroom:desk:state:{\"revision\":\""+Guid.NewGuid()+"\",\"standard\":"+
                (standard?"true":"false")+"}");
        }
        void Frame(bool system){
            int style=GetWindowLong(Handle,-16);
            var inset=PointToScreen(Point.Empty);
            int left=inset.X-Left,top=inset.Y-Top;
            Check(((style&WsCaption)==WsCaption)==system,"Native caption style mismatch");
            Check((style&FrameControls)==FrameControls&&GetSystemMenu(Handle,false)!=IntPtr.Zero,"Lost menu or resize/min/max styles");
            if(Visible){
                const int DWMWA_CAPTION_BUTTON_BOUNDS=5;
                var buttons=new int[4];
                Check(DwmGetWindowAttribute(Handle,DWMWA_CAPTION_BUTTON_BOUNDS,buttons,16)==0,"Cannot read caption bounds");
                int width=buttons[2]-buttons[0];
                Check(system?width>0:width==0,"Unexpected Windows button width: "+width);
            }
            if(system){Check(top>left,"Missing standard title bar");return;}
            Check(left>0&&top==left,"Unexpected top inset");
            Check(Hit(Width/2,1)==12&&Hit(1,Height/2)==10&&Hit(Width-2,Height-2)==17,"Resize grips");
            Check(Hit(Width-30,top+12)==1,"Windows has a hit target over the app controls");
        }
        void VerifyCommands(){
            var outer=Bounds;
            Show();
            try{
                Frame(false);
                Pref(true);Frame(true);Pref(false);Frame(false);
                DeskMessage("frameroom:desk:deskMax");
                Check(WindowState==FormWindowState.Maximized,"Maximize");
                var work=Screen.FromHandle(Handle).WorkingArea;
                var client=RectangleToScreen(ClientRectangle);
                Check(work==client,"Maximize clips content or covers the taskbar");
                Pref(true);
                Check(work.Contains(RectangleToScreen(ClientRectangle)),"Standard caption clips content");
                Pref(false);
                Check(RectangleToScreen(ClientRectangle)==work,"Reapplying the custom caption changed the work area");
                Check(WindowState==FormWindowState.Maximized&&(GetWindowLong(Handle,-16)&WsCaption)!=WsCaption,"Caption after zoom");
                DeskMessage("frameroom:desk:deskMax");
                Check(Bounds==outer&&WindowState==FormWindowState.Normal,"Restore");
                DeskMessage("frameroom:desk:deskMin");
                Check(WindowState==FormWindowState.Minimized,"Minimize");
                WindowState=FormWindowState.Normal;
                Frame(false);
                Pref(true);
                WindowState=FormWindowState.Maximized;
                Pref(false);
                Check(RectangleToScreen(ClientRectangle)==work,"Maximized standard to custom clips content");
                WindowState=FormWindowState.Normal;
                DeskMessage("frameroom:desk:state:{\"revision\":\""+Guid.NewGuid()+"\",\"tray\":true,\"remember\":true}");
                DeskMessage("frameroom:desk:deskClose");
                Application.DoEvents();
                Check(!Visible&&!IsDisposed,"Custom close ignored the tray preference");
            }finally{Hide();}
        }
        internal void Verify(){
            var initial=Handle;var outer=Bounds;
            Pref(false);Frame(true); // WebView2 without draggable regions.
            captionAvailable=true;
            Pref(false);Frame(false);
            Text="FrameRoom test";UpdateStyles();Frame(false);
            Pref(true);Frame(true);
            Pref(false);Frame(false);
            Check(Handle==initial&&Bounds==outer,"Style switch recreated or moved the HWND");
            RecreateHandle();Frame(false);
            VerifyCommands();
            fullscreen=true;FormBorderStyle=FormBorderStyle.None;
            Check((GetWindowLong(Handle,-16)&WsCaption)==0&&ClientSize==Size,"Fullscreen acquired a frame");
            fullscreen=false;FormBorderStyle=FormBorderStyle.Sizable;
            Frame(false);
            Pref(true);Frame(true);
        }
    }
    [STAThread] static int Main(){
        try{
            Application.EnableVisualStyles();
            using(var form=new Shell())form.Verify();
            Console.WriteLine("PASS system button bounds, resize, maximize, restore, minimize, tray close, fallback, handle recreation and fullscreen");
            return 0;
        }catch(Exception e){Console.Error.WriteLine(e);return 1;}
    }
}
