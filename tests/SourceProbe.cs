using System;
using System.Drawing;
using System.Windows.Forms;
class Probe:Form{
    int x;
    Timer timer=new Timer();
    Probe(){
        Text="FrameRoom Test • Red";DoubleBuffered=true;
        Size=new Size(760,430);ShowInTaskbar=false;StartPosition=FormStartPosition.Manual;
        Location=new Point(60,70);
        timer.Interval=16;timer.Tick+=delegate{x=(x+5)%ClientSize.Width;Invalidate();};timer.Start();
    }
    protected override void OnPaint(PaintEventArgs e){
        e.Graphics.Clear(Color.FromArgb(187,24,18));
        e.Graphics.FillRectangle(Brushes.Orange,0,190,ClientSize.Width,46);
        e.Graphics.FillRectangle(Brushes.White,x,0,10,ClientSize.Height);
        using(var font=new Font("Segoe UI",25))e.Graphics.DrawString("FrameRoom   /   01",font,Brushes.White,52,61);
    }
    [STAThread] static void Main(){Application.Run(new Probe());}
}
