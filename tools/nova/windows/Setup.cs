using System;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

internal sealed class Setup:Design {
    readonly string current=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"Programs\NovaCommunity\NOVA");
    readonly string temp=Path.Combine(Path.GetTempPath(),"NOVA-"+Guid.NewGuid().ToString("N"));
    Window win;
    StackPanel options,progress;
    TextBlock phase,detail,percent;
    CheckBox startup,shortcut;
    Button install,close;
    Border fill;
    bool busy,done;
    DispatcherTimer timer=new DispatcherTimer();

    [STAThread]static int Main(string[] args){
        bool first;
        using(var m=new Mutex(true,@"Local\NovaCommunity.Nova.Setup",out first)){
            if(!first)return 1;
            var s=new Setup();
            if(args.Length==1&&args[0]=="--upgrade-existing"){
                if(!File.Exists(Path.Combine(s.current,"NOVA.exe")))return 2;
                return s.Run(s.HasStartup(),s.HasDesktop());
            }
            var app=new Application();
            s.Build();app.Run(s.win);return s.done?0:1;
        }
    }
    bool HasStartup(){return File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),"NOVA Community - Mobile.lnk"));}
    bool HasDesktop(){return File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"NOVA Community.lnk"));}
    void Build(){
        var g=new Grid();
        win=Shell("安装NOVA Community",650,454,g);
        win.Closing+=(sender,e)=>{e.Cancel=busy;};
        var hero=new Grid{Height=146,VerticalAlignment=VerticalAlignment.Top,Background=new LinearGradientBrush(Paint("#152940").Color,Paint("#221F44").Color,10),ClipToBounds=true};
        Place(g,hero);
        var art=Place(hero,Orbit(),0,0,10);art.HorizontalAlignment=HorizontalAlignment.Right;
        var mark=Place(hero,new StackPanel{VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Left},34);
        Place(mark,Logo());Place(mark,Text("把电脑上的 AI 工作带到手机",16,Ink,true),1,9);Drag(win,hero);
        close=Place(g,Tool("\uE8BB","关闭",()=>win.Close()),0,10,12);
        close.HorizontalAlignment=HorizontalAlignment.Right;close.VerticalAlignment=VerticalAlignment.Top;
        options=Place(g,new StackPanel(),34,170,34,0);
        Place(options,Text("安装位置",13,Muted),0,0,0,8);
        var location=Text(current,12,Ink);location.ToolTip=current;
        Place(options,Box(location,Card,10,13));
        var switches=Place(options,Row(),0,20);
        startup=Place(switches,Switch("登录 Windows 后自动启动",HasStartup()));
        shortcut=Place(switches,Switch("创建桌面快捷方式",!File.Exists(Path.Combine(current,"NOVA.exe"))||HasDesktop()),36);
        Place(options,Text("先绑定手机，再任选 Codex、Cursor 或 WorkBuddy。升级保留绑定。",12,Muted),0,22);
        progress=Place(g,new StackPanel(),34,205,34,0);
        progress.Visibility=Visibility.Collapsed;
        phase=Place(progress,Text("正在安装",21,Ink,true));
        detail=Place(progress,Text("正在准备安装文件…",13,Muted),0,12);
        var track=Place(progress,Box(null,Line,5),0,22);track.Height=7;
        fill=Box(null,Accent,5);fill.Width=1;fill.HorizontalAlignment=HorizontalAlignment.Left;track.Child=fill;
        percent=Place(progress,Text("0%",12,Accent),0,8);
        var foot=Place(g,new Grid{VerticalAlignment=VerticalAlignment.Bottom},34,0,34,26);
        Place(foot,Text("极艺贝    /    NOVA "+Version+"    ·    Windows x64",12,Muted));
        install=Place(foot,Primary(File.Exists(Path.Combine(current,"NOVA.exe"))?"立即升级":"一键安装",Start,144));
        install.HorizontalAlignment=HorizontalAlignment.Right;
        timer.Interval=TimeSpan.FromMilliseconds(180);
        timer.Tick+=delegate{
            int v;try { if(int.TryParse(File.ReadAllText(Path.Combine(temp,"progress")),out v))Update(v); }catch(IOException){}
        };
    }
    void Update(int value){
        value=Math.Max(0,Math.Min(value,100));
        percent.Text=value+"%";fill.Width=580*value/100.0;
        detail.Text=value==100?"打开 NOVA，连接你的手机。":value<10?"正在准备安装文件…":value<90?"正在安装 NOVA 和本机运行环境…":"正在配置快捷方式和自启选项…";
    }
    async void Start(){
        if(busy)return;
        if(done){Process.Start(Path.Combine(current,"NOVA.exe"));win.Close();return;}
        Mutex running;
        if(Mutex.TryOpenExisting(@"Local\NovaCommunity.Nova.Desktop.Tray",out running)){
            running.Dispose();
            Dialog(win,"请先退出正在运行的 NOVA","请先确认后台任务已结束，再右键单击托盘中的 NOVA 图标，选择退出。","知道了",null);return;
        }
        bool auto=startup.IsChecked==true,desk=shortcut.IsChecked==true;
        busy=true;install.IsEnabled=close.IsEnabled=false;
        options.Visibility=Visibility.Collapsed;progress.Visibility=Visibility.Visible;
        timer.Start();int code=await Task.Run(()=>Run(auto,desk));timer.Stop();
        busy=false;install.IsEnabled=close.IsEnabled=true;
        if(code!=0){
            options.Visibility=Visibility.Visible;progress.Visibility=Visibility.Collapsed;
            Dialog(win,"安装未完成","请检查磁盘空间、目录权限和旧版本是否已退出，再重试。错误码 "+code,"知道了",null);return;
        }
        done=true;Update(100);phase.Text="安装完成";install.Content="打开 NOVA";
    }
    int Run(bool auto,bool desk){
        string engine=Path.Combine(temp,"install.exe");
        try{
            Directory.CreateDirectory(temp);
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("engine"))
            using(var f=new FileStream(engine,FileMode.CreateNew,FileAccess.Write,FileShare.None))stream.CopyTo(f);
            string tasks=(auto?"startup":"!startup")+","+(desk?"desktop":"!desktop");
            var info=new ProcessStartInfo(engine,"/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=\""+tasks+"\""){UseShellExecute=false,WorkingDirectory=temp,CreateNoWindow=true};
            using(var p=Process.Start(info)){p.WaitForExit();return p.ExitCode;}
        }catch{return 100;}
        finally{
            try{File.Delete(engine);File.Delete(Path.Combine(temp,"progress"));Directory.Delete(temp,false);}catch{}
        }
    }
}
