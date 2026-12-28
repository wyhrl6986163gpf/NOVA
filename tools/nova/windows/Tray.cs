using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using System.Windows.Input;
using Forms=System.Windows.Forms;
using Data=System.Collections.Generic.Dictionary<string,object>;

internal sealed class NovaTray : Design {
    const string Home = "http://127.0.0.1:43926";
    const string Caption = "NOVA Community";
    static readonly string ProgramPath=Forms.Application.ExecutablePath;
    static readonly string Folder=Path.GetDirectoryName(ProgramPath);
    static readonly string Startup=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),"NOVA Community - Mobile.lnk");
    static readonly string DataDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"NovaCommunity\Nova");
    static readonly string Pref=Path.Combine(DataDir,"close-mode.txt");
    readonly Forms.NotifyIcon tray=new Forms.NotifyIcon();
    readonly DispatcherTimer timer=new DispatcherTimer();
    Window win,menu;
    Process supervisor;
    bool checking,quitting,acting;
    int misses,page;
    Data state;
    Button[] nav=new Button[5];
    Grid body;
    string[] pages={"工作台","手机绑定","智能体设置","偏好设置","接入中心"};
    string mode="ask";
    string currentStatus="正在启动";
    TextBlock status,headline,connection,agentSummary,phoneTime,pairTitle,pairInfo;
    Button invite,unlink,bindButton;
    Image phoneQR,downloadQR;
    CheckBox automatic,agentSwitch,projectSwitch;
    string lastQR="";
    EventWaitHandle wake;
    RegisteredWaitHandle callback;
    static bool Same(string a,string b) { return string.Equals(a,b,StringComparison.OrdinalIgnoreCase); }
    static dynamic Link() {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        return shell.CreateShortcut(Startup);
    }
    // Only migrate the former project launcher, never replace an unrelated shortcut.
    static bool Owned(dynamic link, bool migrate) {
        string target = link.TargetPath, args = link.Arguments, wd = link.WorkingDirectory;
        if (Same(target,ProgramPath) && args=="--startup") return true;
        string powershell = Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
        return migrate && Same(target,powershell) && Path.IsPathRooted(wd) &&
            Same(args,"-NoProfile -NonInteractive -File \""+Path.Combine(wd,@"tools\nova\launch.ps1")+"\"");
    }
    static bool Enabled() {
        return File.Exists(Startup) && Owned(Link(),false);
    }
    static void Configure(bool enable, bool migrate) {
        dynamic link=Link();
        if (File.Exists(Startup) && !Owned(link,migrate))
            throw new IOException("同名的启动快捷方式不属于此安装，已保留原文件。");
        if(!enable) {
            if(File.Exists(Startup)) File.Delete(Startup);
            return;
        }
        link.TargetPath=ProgramPath;
        link.Arguments="--startup";
        link.WorkingDirectory=Folder;
        link.WindowStyle=7;
        link.IconLocation=ProgramPath+",0";
        link.Description="NOVA · 登录后在托盘连接手机与智能体";
        link.Save();
        if(!Enabled())throw new IOException("无法保存登录自启设置。");
    }
    static Data Post(string route,string token=null){return (Data)Request(route,token);}
    static object Request(string route,string token) {
        var req=(HttpWebRequest)WebRequest.Create(Home+"/"+route);
        req.Method="POST";
        req.Proxy=null;
        req.AllowAutoRedirect=false;
        req.Timeout=route=="status"?2400:35000;
        req.ReadWriteTimeout=req.Timeout;
        req.ContentType="application/json";
        req.Headers.Add("Origin",Home);
        if(token!=null)req.Headers.Add("X-Control",token);
        using(var w=new StreamWriter(req.GetRequestStream()))w.Write("{}");
        using(var r=req.GetResponse())
        using(var body=new StreamReader(r.GetResponseStream()))
            return new JavaScriptSerializer().DeserializeObject(body.ReadToEnd());
    }
    static Dictionary<string,object> State() {
        try {
            var s=Post("status");
            Guid id;
            if(s.ContainsKey("token") && Guid.TryParse(s["token"] as string,out id)
                && (s.ContainsKey("installed")||s.ContainsKey("downloadQR"))) return s;
        }catch{}
        return null;
    }
    static bool Flag(Dictionary<string,object> s,string key) {
        return s.ContainsKey(key)&&object.Equals(s[key],true);
    }
    void Launch() {
        string workspace=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"NovaCommunity\Nova\Workspace");
        Directory.CreateDirectory(workspace);
        var info=new ProcessStartInfo(Path.Combine(Folder,"node.exe"),
            "\""+Path.Combine(Folder,@"tools\nova\supervisor.mjs")+"\" --installed");
        info.UseShellExecute=false;
        info.CreateNoWindow=true;
        info.WorkingDirectory=workspace;
        supervisor=Process.Start(info);
    }

    [STAThread] static int Main(string[] args){
        string action=args.Length==0?"":args[0];
        try{
            if(action=="--startup-on"||action=="--startup-off"||action=="--uninstall"){
                if(action!="--uninstall"||Enabled())Configure(action=="--startup-on",action!="--uninstall");
                return 0;
            }
            if(action=="--check-startup")return Enabled()?0:1;
            bool first;
            using(var mutex=new Mutex(true,@"Local\NovaCommunity.Nova.Desktop.Tray",out first))
            using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\NovaCommunity.Nova.Show")){
                if(!first){if(action!="--startup")signal.Set();return 0;}
                var app=new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};
                var desktop=new NovaTray();
                desktop.Start(signal,action!="--startup");
                app.Run();
                desktop.Dispose();
            }
            return 0;
        }catch(Exception e){
            if(action!="--startup"&&action!="--uninstall"&&!action.StartsWith("--startup-"))
                Dialog(null,"无法启动 NOVA",e.Message,"关闭",null);
            return 2;
        }
    }
    void Start(EventWaitHandle signal,bool visible){
        Directory.CreateDirectory(DataDir);
        if(File.Exists(Pref))mode=File.ReadAllText(Pref).Trim();
        Build();
        wake=signal;
        callback=ThreadPool.RegisterWaitForSingleObject(wake,delegate{win.Dispatcher.BeginInvoke(new Action(Show));},null,-1,false);
        tray.Icon=System.Drawing.Icon.ExtractAssociatedIcon(ProgramPath);
        tray.Text=Caption;
        tray.MouseClick+=(s,e)=>win.Dispatcher.BeginInvoke(new Action(e.Button==Forms.MouseButtons.Right?(Action)TrayMenu:Show));
        tray.Visible=true;
        if(visible)Show();
        timer.Interval=TimeSpan.FromMilliseconds(850);
        timer.Tick+=delegate{Poll();};
        timer.Start();
        win.Dispatcher.BeginInvoke(new Action(Poll));
    }
    void Show(){
        if(menu!=null)menu.Hide();
        win.Show();
        if(win.WindowState==WindowState.Minimized)win.WindowState=WindowState.Normal;
        win.Activate();win.Topmost=true;win.Topmost=false;
        automatic.IsChecked=Enabled();
    }
    void TrayMenu(){
        if(menu!=null)menu.Close();
        var g=new Grid();menu=Shell(Caption,232,270,g);menu.ShowInTaskbar=false;
        menu.WindowStartupLocation=WindowStartupLocation.Manual;
        var container=Place(g,new StackPanel(),10,12,10);
        Place(container,Text("NOVA   ·   "+currentStatus,12,Accent,true),10,3,0,10);
        Action<string,Action> add=(label,fn)=>{
            var b=Place(container,Btn(label,()=>{menu.Hide();fn();},0,"#142138",Ink,36),0,3);
            b.HorizontalContentAlignment=HorizontalAlignment.Left;
        };
        add("打开工作台",()=>{Show();Navigate(0);});
        add("智能体接入中心",()=>{Show();Navigate(4);});
        add("手机绑定",()=>{Show();Navigate(1);});
        add((Enabled()?"✓  ":"    ")+"登录后自动启动",()=>Auto(!Enabled()));
        add("退出 NOVA",()=>Quit(true));
        var m=menu;
        m.Deactivated+=delegate{m.Hide();};
        m.KeyDown+=(s,e)=>{if(e.Key==Key.Escape)m.Hide();};
        var point=Forms.Cursor.Position;
        var area=Forms.Screen.FromPoint(point).WorkingArea;
        m.SourceInitialized+=delegate{
            var transform=PresentationSource.FromVisual(m).CompositionTarget.TransformFromDevice;
            var p=transform.Transform(new Point(point.X,point.Y));var max=transform.Transform(new Point(area.Right,area.Bottom));var min=transform.Transform(new Point(area.Left,area.Top));
            m.Left=Math.Max(min.X,Math.Min(p.X-40,max.X-m.Width-4));
            m.Top=Math.Max(min.Y,Math.Min(p.Y-m.Height-4,max.Y-m.Height-4));
        };
        m.Topmost=true;m.Show();m.Activate();
    }
    void Auto(bool enable){
        try{ Configure(enable,false); }
        catch(Exception e){Dialog(win,"自启设置未保存",e.Message,"知道了",null);}
        automatic.IsChecked=Enabled();
    }
    void Save(string next){
        mode=next;
        try{File.WriteAllText(Pref,next);}catch{Dialog(win,"设置未保存","请检查当前用户的数据目录权限。","知道了",null);}
    }
    void CloseWindow(){
        if(quitting)return;
        if(mode=="tray"){win.Hide();return;}
        if(mode=="quit"){Quit(false);return;}
        var remember=Switch("记住选择",false);
        int result=Dialog(win,"关闭 NOVA 后怎么做？","最小化到托盘后，手机仍然可以连接。退出会停止连接，正在运行的后台任务可能中断。","最小化到托盘","退出程序",remember);
        if(result==0)return;
        if(remember.IsChecked==true)Save(result==1?"tray":"quit");
        if(result==1)win.Hide();else Quit(false);
    }
    async void Quit(bool confirm){
        if(quitting||confirm&&Dialog(win,"退出 NOVA？","手机将暂时离线，后台任务可能中断。下次启动时将恢复绑定。","确认退出")!=1)return;
        quitting=true;
        try{
            await Task.Run(()=>{
                var s=State();
                if(s!=null)Post("stop",(string)s["token"]);
                if(supervisor!=null&&!supervisor.WaitForExit(9000))throw new Exception();
            });
            Application.Current.Shutdown();
        }catch{quitting=false;Dialog(win,"暂时无法退出","服务仍在结束任务，请稍后重试。","知道了",null);}
    }
    void Dispose(){timer.Stop();tray.Visible=false;tray.Dispose();callback.Unregister(null);if(supervisor!=null)supervisor.Dispose();}
    void Build(){
        var grid=Columns(185,0);
        win=Shell(Caption,988,674,grid,true);win.MinWidth=902;win.MinHeight=620;
        win.Closing+=(s,e)=>{if(!quitting){e.Cancel=true;win.Dispatcher.BeginInvoke(new Action(CloseWindow));}};
        var rail=new Grid{Background=Paint("#101A2D")};
        Place(grid,rail);
        var left=Place(rail,new StackPanel(),15,20,15);
        Place(left,Logo(),12,0,0,46);
        var symbols=new[]{"\uE80F","\uE8EA","\uE8B7","\uE713","\uE756"};
        foreach(int i in new[]{0,4,1,3}){
            int j=i;var b=nav[i]=Place(left,Btn("",()=>Navigate(j),0,Base,Ink,46),0,0,0,7);
            b.HorizontalContentAlignment=HorizontalAlignment.Left;
            var content=Row();Place(content,Glyph(symbols[i],17,Accent),5,0,13);
            Place(content,Text(pages[i],14,Ink,true));b.Content=content;
        }
        var corner=Place(rail,new StackPanel{VerticalAlignment=VerticalAlignment.Bottom},23,0,12,25);
        Place(corner,Text("NOVA  /  "+Version,11,Muted,true));
        var right=Second(Place(grid,new Grid()));
        right.RowDefinitions.Add(new RowDefinition{Height=new GridLength(76)});
        right.RowDefinitions.Add(new RowDefinition());
        var header=Place(right,new Grid{Background=Brushes.Transparent});
        Drag(win,header,true);Drag(win,rail,true);
        headline=Place(header,Text("工作台",22,Ink,true),30);
        var tools=Place(header,Row(),0,0,16);
        tools.HorizontalAlignment=HorizontalAlignment.Right;
        status=Text(currentStatus,12,Green,true);
        Place(tools,Box(status,"#163039",13,9),0,0,16);
        Place(tools,Tool("\uE921","最小化",()=>win.WindowState=WindowState.Minimized));
        Place(tools,Tool("\uE922","最大化或还原",()=>Maximize(win)));
        Place(tools,Tool("\uE8BB","关闭",CloseWindow));
        body=Place(right,new Grid(),30,4,30,20);Grid.SetRow(body,1);
        Dashboard();Devices();AgentDetail();Settings();Guide();Navigate(0);
    }
    void Navigate(int index){
        page=index;
        for(int i=0;i<nav.Length;i++){
            if(nav[i]!=null)nav[i].Background=Paint(i==(page==2?4:page)?"#253953":"#00101A2D");
            body.Children[i].Visibility=i==page?Visibility.Visible:Visibility.Collapsed;
        }
        headline.Text=page==2?appNames[selectedApp]+" 设置":page==4?"智能体接入中心":pages[page];
        if(index==4||index==2){DrawGuide();Probe();}
        if(index==3)automatic.IsChecked=Enabled();
    }
    void Dashboard(){
        var panel=new StackPanel(); Place(body,new ScrollViewer{Content=panel,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        var hero=new Grid{Height=204,ClipToBounds=true};
        var card=Place(panel,Box(hero));
        card.Background=new LinearGradientBrush(Paint("#182D48").Color,Paint("#201E48").Color,15);
        var art=Place(hero,Orbit(),0,0,2);art.HorizontalAlignment=HorizontalAlignment.Right;
        var content=Place(hero,new StackPanel{Width=335,HorizontalAlignment=HorizontalAlignment.Left},25,22);
        Place(content,Text("我的工作站",12,Accent,true));
        Place(content,Text(Environment.MachineName,24,Ink,true),0,7);
        connection=Place(content,Text("正在连接本机服务…",13,Muted),0,7);
        bindButton=Place(content,Primary("绑定手机",()=>Navigate(1),118),0,21);bindButton.HorizontalAlignment=HorizontalAlignment.Left;
        var facts=Place(panel,Columns(0,0),0,14);
        agentSummary=Text("正在同步",16,Ink,true);phoneTime=Text("等待连接",16,Ink,true);
        Place(facts,Fact("已授权智能体",agentSummary,"\uE756",4),0,0,7);
        Second(Place(facts,Fact("手机上次连接",phoneTime,"\uE8EA",1),7));
        var agentHeader=Place(panel,new Grid(),0,14,0,8);
        Place(agentHeader,Text("本机智能体",17,Ink,true));
        Place(agentHeader,Btn("接入中心  ›",()=>Navigate(4),110,"#1D334C",Accent,32)).HorizontalAlignment=HorizontalAlignment.Right;
        var agents=new StackPanel(); Place(panel,Box(agents,Card,15,6));
        foreach(int i in new[]{0,3,4,5,6,7}){
            var g=Place(agents,new Grid{Height=48},14,0,14);
            var badge=Place(g,Box(Glyph(i==0?"\uE756":i==3?"\uE7C9":"\uE821",18,i==0?Accent:i==3?Violet:i==5?Green:"#FFCC88"),"#22314A",11,10));
            badge.HorizontalAlignment=HorizontalAlignment.Left;badge.VerticalAlignment=VerticalAlignment.Center;
            Place(g,Text(appNames[i],14,Ink,true),56);
            dashStatus[i]=Place(g,Text("正在检测",12,Muted),170,0,178);
            Place(g,Actions(i,true));
        }
    }
    Border Fact(string title,TextBlock value,string icon,int dest){
        var g=new Grid{Height=82};var p=Place(g,new StackPanel{VerticalAlignment=VerticalAlignment.Center},20,0,43);
        Place(p,Text(title,12,Muted));Place(p,value,0,6);
        Place(g,Glyph(icon,19,Accent),0,0,20).HorizontalAlignment=HorizontalAlignment.Right;
        var b=Box(g);b.Cursor=Cursors.Hand;b.MouseLeftButtonUp+=delegate{Navigate(dest);};return b;
    }
    Image QR(StackPanel stack){
        var image=new Image{Width=198,Height=198,Stretch=Stretch.Uniform};
        RenderOptions.SetBitmapScalingMode(image,BitmapScalingMode.HighQuality);
        var frame=Place(stack,Box(image,"#FFFFFF",12,4),0,20,0,18);
        frame.HorizontalAlignment=HorizontalAlignment.Center;return image;
    }
    void Devices(){
        var panel=Place(body,new StackPanel());
        var cols=Place(panel,Columns(0,0));
        var a=new StackPanel();var b=new StackPanel();
        Place(cols,Box(a,Card,16,23),0,0,8);
        Second(Place(cols,Box(b,Card,16,23),8));
        Place(a,Text("01   /   安装安卓端",17,Ink,true));
        Place(a,Text("用系统相机或浏览器扫描下载",13,Muted),0,8);
        downloadQR=QR(a);
        Place(a,Text("已安装可直接在手机设置内更新",12,Muted)).HorizontalAlignment=HorizontalAlignment.Center;
        Place(b,Text("02   /   绑定这台电脑",17,Ink,true));
        Place(b,Text("在手机 NOVA 首页点「扫码」",13,Muted),0,8);
        phoneQR=QR(b);
        var mark=Place(b,Glyph("\uE73E",57,Green));
        mark.HorizontalAlignment=HorizontalAlignment.Center;mark.Visibility=Visibility.Collapsed;
        mark.Margin=new Thickness(0,86,0,86);
        phoneQR.Tag=mark;
        pairTitle=Place(b,Text("等待连接",14,Accent,true));pairTitle.HorizontalAlignment=HorizontalAlignment.Center;
        pairInfo=Place(b,Text("",12,Muted),0,6);pairInfo.HorizontalAlignment=HorizontalAlignment.Center;
        invite=Place(b,Primary("生成绑定码",()=>Act("renew")),0,14);invite.IsEnabled=false;
        unlink=Place(b,Btn("解除绑定",delegate{
            if(Dialog(win,"解除手机绑定？","手机将立即失去访问权限，接管的任务可能中断。重新绑定后需重新授权。","解除绑定")==1)Act("revoke");
        },130,"#3A2438",Red),0,14);
        unlink.Visibility=Visibility.Collapsed;
        var note=Place(panel,Text("左边下载 App，右边绑定电脑。绑定码 2 分钟内有效，限本人使用。绑定后，去接入中心点「管理」授权。",13,Muted),2,18);note.TextWrapping=TextWrapping.Wrap;
    }
    readonly Button[] disconnects=new Button[8],dashDisconnects=new Button[8];
    readonly TextBlock[] dashStatus=new TextBlock[8];
    readonly string[] commands=new string[8],actionNames=new string[8];
    int selectedApp;
    TextBlock detailBadge,detailHelp,detailPolicy,detailSummary;
    Button detailAction,detailLaunch,detailOff;
    string Grant(int i){
        if(state==null||!state.ContainsKey("disconnectRefs"))return null;
        var refs=state["disconnectRefs"] as Data;
        return refs!=null&&refs.ContainsKey(appIds[i]) ? refs[appIds[i]] as string : null;
    }
    void Disconnect(int i){
        string grant=Grant(i);
        if(acting||grant==null)return;
        if(Dialog(win,"断开 "+appNames[i]+"？","将撤销手机对这款 AI 的会话访问，正在处理的任务可能中断。保留桌面账号、历史记录、手机绑定和其他 AI 的授权。","确认断开","取消")==1)
            Act("disconnect/"+appIds[i]+"/"+grant);
    }
    StackPanel Actions(int i,bool compact){
        var row=Row();
        var off=Place(row,Btn("断开",()=>Disconnect(i),68,"#332637",Red,36),0,0,9);
        off.IsEnabled=false;if(i==7)off.Visibility=Visibility.Collapsed;
        if(compact)dashDisconnects[i]=off;else disconnects[i]=off;
        Place(row,Btn("管理",()=>{selectedApp=i;Navigate(2);},88,Accent,Base,36));
        row.HorizontalAlignment=HorizontalAlignment.Right;
        return row;
    }
    void AgentDetail(){
        var p=new StackPanel();
        Place(body,new ScrollViewer{Content=p,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        var bar=Place(p,new Grid());
        Place(bar,Btn("‹  接入中心",()=>Navigate(4),108,"#1B3049",Accent,34)).HorizontalAlignment=HorizontalAlignment.Left;
        Place(bar,Btn("重新检测",Probe,98,"#1B3049",Accent,34)).HorizontalAlignment=HorizontalAlignment.Right;
        var main=new Grid();var card=Place(p,Box(main,Card,16,22),0,16);
        card.Background=new LinearGradientBrush(Paint("#13334A").Color,Paint("#27224B").Color,12);
        var lines=Place(main,new StackPanel(),0,0,150);
        detailBadge=Place(lines,Text("",18,Ink,true));
        detailHelp=Place(lines,Text("",13,"#CAD9EA"),0,10);
        detailHelp.TextWrapping=TextWrapping.Wrap;detailHelp.LineHeight=21;
        detailAction=Place(main,Primary("连接",()=>GuideAction(selectedApp),132));
        detailAction.HorizontalAlignment=HorizontalAlignment.Right;
        var access=new StackPanel();Place(p,Box(access,Card,16,22),0,14);
        Place(access,Text("手机会话授权",16,Ink,true));
        detailSummary=Place(access,Text("",13,Accent,true),0,12);
        detailPolicy=Place(access,Text("",13,Muted),0,10);
        detailPolicy.TextWrapping=TextWrapping.Wrap;detailPolicy.LineHeight=22;
        var tools=Place(access,Row(),0,18);
        detailLaunch=Place(tools,Btn("打开应用",()=>Act("setup/launch/"+appIds[selectedApp]),116,"#223752",Accent));
        detailOff=Place(tools,Btn("断开",()=>Disconnect(selectedApp),92,"#332637",Red),10);
        var foot=Place(p,Text("断开只撤销本应用的手机会话权限，不退出账号或删除历史。",12,Muted),3,14);
        foot.TextWrapping=TextWrapping.Wrap;
    }
    void DrawDetail(){
        int i=selectedApp;
        bool granted=Grant(i)!=null;
        detailBadge.Text=appNames[i]+"   ·   "+badges[i].Text;
        detailHelp.Text=descriptions[i].Text;
        detailAction.Content=actionNames[i];
        detailAction.IsEnabled=commands[i]!=null&&!acting&&state!=null;
        detailOff.IsEnabled=granted&&!acting;
        detailOff.Visibility=i==7?Visibility.Collapsed:Visibility.Visible;
        detailLaunch.Visibility=i>=5?Visibility.Collapsed:Visibility.Visible;
        detailLaunch.IsEnabled=state!=null&&!acting&&Check(appIds[i]+"App")!="missing";
        detailSummary.Text=i==7?"仅启动":granted?"已授权":"未授权";
        if(i==0&&granted)detailSummary.Text+=Flag(state,"allProjects")?"   ·   "+state["projects"]+" 个项目，"+state["total"]+" 条会话":"   ·   保留旧版已授权会话";
        detailPolicy.Text=i==0?(granted&&!Flag(state,"allProjects")?"当前仅可续聊原先授权的对话。若需完整功能，可断开后重新授权。":"授权后手机可访问全部未归档项目和会话、浏览电脑文件夹、新建和管理对话，以及接管任务并审批操作。"):
            i==7?"可在手机接入中心查看运行状态并启动豆包工作。会话和文件操作仍在豆包工作内完成。":
            i==6?"使用已安装的 Claude Code 和 Claude Agent ACP 适配器。授权后可在本机共享项目中创建任务、读取可恢复的会话并确认工具调用。":
            i==5?"DeepSeek Harness 使用本机账号和配置。手机可以在共享目录创建会话、恢复可用的 DSH 会话、发送文字和审批工具调用。历史消息不回放。":
            i==3?"请单独登录 Cursor Agent。手机可续聊 Agent 会话、查看编辑器历史并创建新对话。首次使用项目时请在电脑确认目录信任。":
            "请登录 WorkBuddy 并打开任务侧栏。手机可查看和切换桌面任务、发送消息。使用时保持电脑解锁，工具权限在电脑确认。";
    }
    void AllowCodex(){
        var s=state;
        if(s==null||!s.ContainsKey("codexConsent"))return;
        if(Dialog(win,"授权手机使用 Codex？","允许已绑定手机查看全部未归档会话、发送消息和附件、在已有项目新建对话、管理会话、接管任务并审批命令和文件权限。仅向你信任的手机授权。","确认授权","取消",null,118)==1)
            Act("codex/enable/"+s["codexConsent"]);
    }
    Data diagnostics;
    bool probing,initialGuide=true,guidePairing;
    DateTime nextProbe=DateTime.MinValue,connectingSince=DateTime.UtcNow;
    TextBlock guideIntro,guideFoot,guideHelp;
    Button recheck,guideNext;
    readonly TextBlock[] stages=new TextBlock[3];
    readonly TextBlock[] descriptions=new TextBlock[8],badges=new TextBlock[8];
    readonly Button[] actions=new Button[8];
    static readonly string[] appIds={"codex","","","cursor","workbuddy","dsh","claude","doubao"};
    static readonly string[] appNames={"Codex","手机绑定","手机管理","Cursor","WorkBuddy","DSH","Claude Code","豆包工作"};
    string lastJobs="";
    void Guide(){
        var content=new StackPanel();
        Place(body,new ScrollViewer{Content=content,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        var hero=new Grid();
        var card=Place(content,Box(hero,Card,16,17));
        card.Background=new LinearGradientBrush(Paint("#13334A").Color,Paint("#27224B").Color,12);
        var title=Place(hero,new StackPanel(),2,0,138);
        var progress=Place(title,Row());
        for(int i=0;i<3;i++){
            if(i>0)Place(progress,Text("────",10,"#496181"),13,0,13);
            stages[i]=Place(progress,Text("",12,Muted,true));
        }
        guideIntro=Place(title,Text("正在扫描这台电脑",19,Ink,true),0,11);
        guideHelp=Place(title,Text("",12,"#B3C7E2"),0,5);
        guideHelp.TextWrapping=TextWrapping.Wrap;guideHelp.LineHeight=19;
        guideNext=Place(hero,Primary("下一步",()=>{var act=guideNext.Tag as Action;if(act!=null)act();},125));
        guideNext.HorizontalAlignment=HorizontalAlignment.Right;
        var links=Place(content,Columns(0,0),0,12);
        for(int i=1;i<=2;i++){
            int index=i;
            var row=new Grid();
            var wrap=Place(links,Box(row,"#142137",13,13),i==1?0:5,0,i==1?5:0);
            Grid.SetColumn(wrap,i-1);
            var lines=Place(row,new StackPanel(),2,1,100,1);
            var head=Place(lines,Row());
            Place(head,Text(appNames[i],13,Ink,true));
            badges[i]=Place(head,Text("",11,Accent,true),9);
            descriptions[i]=Place(lines,Text("",12,Muted),0,5);
            actions[i]=Place(row,Btn("",()=>GuideAction(index),94,"#223752",Accent,34));
            actions[i].HorizontalAlignment=HorizontalAlignment.Right;
        }
        var listTitle=Place(content,new Grid(),2,10,0,0);
        Place(listTitle,Text("本机智能体",15,Ink,true));
        recheck=Place(listTitle,Btn("重新检测",Probe,94,"#142137",Accent,30));
        recheck.HorizontalAlignment=HorizontalAlignment.Right;
        foreach(int i in new[]{0,3,4,5,6,7}){
            var row=new Grid{MinHeight=50};
            Place(content,Box(row,Card,14,11),0,8);
            string color=i==0?Accent:i==3?Violet:i==5?Green:"#FFCC88";
            var icon=Place(row,Box(Glyph(i==0?"\uE756":i==3?"\uE7C9":"\uE821",20,color),i==0?"#173446":i==3?"#30294A":"#3A3032",13,12),2);
            icon.HorizontalAlignment=HorizontalAlignment.Left;icon.VerticalAlignment=VerticalAlignment.Center;
            var lines=Place(row,new StackPanel{VerticalAlignment=VerticalAlignment.Center},61,0,184);
            var head=Place(lines,Row());Place(head,Text(appNames[i],15,Ink,true));
            badges[i]=Place(head,Text("",12,Muted,true),14);
            descriptions[i]=Place(lines,Text("",12,Muted),0,6);
            descriptions[i].TextWrapping=TextWrapping.Wrap;
            Place(row,Actions(i,false),0,0,2);
        }
        guideFoot=Place(content,Text("登录和权限检查仅在本机进行。",12,Muted),3,14);
        guideFoot.TextWrapping=TextWrapping.Wrap;
        DrawGuide();
    }
    string Check(string key){
        return diagnostics!=null&&diagnostics.ContainsKey(key)?diagnostics[key] as string:"unknown";
    }
    Data Job(int i){
        var jobs=state!=null&&state.ContainsKey("center")?state["center"] as Data:null;
        return jobs!=null&&jobs.ContainsKey(appIds[i])?jobs[appIds[i]] as Data:null;
    }
    void Step(int i,string tag,string desc,string label,string command,bool ok=false){
        badges[i].Text=tag;badges[i].Foreground=Paint(ok?Green:"#FFCB8E");
        descriptions[i].Text=desc;descriptions[i].ToolTip=desc;
        commands[i]=command;actionNames[i]=label;
        if(i!=1&&i!=2)return;
        actions[i].Content=label;actions[i].Tag=command;
        actions[i].IsEnabled=command!=null&&!acting&&state!=null;
        bool primary=command=="connect"||command=="install"||command=="installAuthorize"||command=="authorize";
        actions[i].Background=Paint(primary?"#8DE8FF":"#203854");
        actions[i].Foreground=Paint(primary?"#102033":Accent);
    }
    async void ConfirmWorkspace(){
        if(state==null||acting||!state.ContainsKey("reviewWorkspace"))return;
        var s=state;
        string request=s["reviewWorkspace"] as string;
        acting=true;
        try{
            var response=await Task.Run(()=>Post("setup/workspace/"+request,(string)s["token"]));
            string path=(string)response["cwd"];
            var frame=new Grid();
            var g=Place(frame,new StackPanel());
            var w=Shell("Cursor 目录确认",540,325,frame);w.Owner=win;w.WindowStartupLocation=WindowStartupLocation.CenterOwner;
            var title=Place(g,Text("核对 Cursor 项目目录",18,Ink,true),24,22);Drag(w,title);
            var text=Place(g,Text("仅在你认识并信任此文件夹的内容时继续。打开后由 Cursor 询问是否信任，请在官方窗口内自行确认。",13,Muted),24,14,24);
            text.TextWrapping=TextWrapping.Wrap;
            var pathText=Text(path,13,Accent,true);pathText.TextWrapping=TextWrapping.Wrap;pathText.TextTrimming=TextTrimming.None;
            Place(g,Box(new ScrollViewer{Content=pathText,Height=72,VerticalScrollBarVisibility=ScrollBarVisibility.Auto},Card,12,12),24,14,24);
            var bar=Place(g,Row(),0,16,24);bar.HorizontalAlignment=HorizontalAlignment.Right;
            Place(bar,Btn("取消",()=>w.Close(),98),0,0,12);
            Place(bar,Primary("打开 Cursor 确认",()=>{w.DialogResult=true;},155));
            w.KeyDown+=(sender,e)=>{if(e.Key==Key.Escape)w.Close();};
            if(w.ShowDialog()!=true)return;
            var fresh=await Task.Run(()=>Post("setup/workspace/"+request,(string)s["token"]));
            string script=(string)fresh["script"];
            if(path!=(string)fresh["cwd"]||!File.Exists(script)||script.Contains("\"")||!Directory.Exists(path))throw new IOException();
            Process.Start(new ProcessStartInfo(Path.Combine(Folder,"node.exe"),"\""+script+"\""){WorkingDirectory=path,UseShellExecute=true,WindowStyle=ProcessWindowStyle.Normal});
            guideFoot.Text="请在 Cursor 官方窗口确认目录信任，完成后从手机重新打开会话。";
        }catch{Dialog(win,"无法打开目录","请确认项目仍然存在，并从手机重新打开会话。","知道了",null);}
        finally{acting=false;DrawGuide();}
    }
    bool ShowJob(int i){
        var job=Job(i);
        if(job==null)return false;
        string phase=job["phase"] as string;
        if(Flag(job,"active")){
            string desc="正在验证会话连接，请稍候。",tag="验证中";
            if(phase=="installing"){tag="安装中";desc="正在通过 Windows 安装，请留意系统提示。";}
            if(phase=="launching"){tag="启动中";desc="正在启动 "+appNames[i]+"，完成后自动检测。";}
            if(phase=="login"){tag="等待登录";desc=i==3?"请在浏览器完成 Cursor Agent 登录，完成后自动验证。":"请在 Codex 窗口登录，完成后自动验证。";}
            if(phase=="component"){tag="等待组件";desc="请打开并登录 Cursor。若组件一直未就绪，请更新 Cursor 后重试。";}
            if(phase=="desktop"){tag="等待窗口";desc="请登录 WorkBuddy，打开任务侧栏。保持电脑解锁。";}
            Step(i,tag,desc,phase=="installing"?"安装中…":"停止检测",phase=="installing"?null:"cancel");
            return true;
        }
        if(i!=4&&Check(appIds[i])=="ready")return false;
        if(phase=="manual"&&Check(appIds[i]+"App")=="missing"){
            Step(i,"需手动安装","系统未完成安装。请到官网安装，返回后点「重新检测」。","前往官网","website");return true;
        }
        if(i==4&&Check("workbuddy")=="ready"&&Flag(state,"workbuddyAccess"))return false;
        if(phase=="failed"||phase=="expired"||phase=="unsupported"||phase=="canceled"){
            Step(i,phase=="expired"?"等待超时":"接入未完成",phase=="canceled"?"授权已变化，请重新确认。":"请检查登录状态、应用版本和网络，再试一次。","重试","retry");
            return true;
        }
        return false;
    }
    void NextStep(bool service,bool paired,bool access,int count) {
        bool busy=!service||acting;
        string title,desc,label;
        Action action=null;
        int step;
        if(!paired){
            step=1;title="先绑定手机，任选一个 AI";
            desc=service?"手机扫左侧下载码安装 NOVA，再用应用扫右侧绑定码。各应用可独立使用。":"正在启动 NOVA，绑定手机无需预先安装任何 AI。";
            label=service?"去绑定":"启动中";
            if(actions[1].IsEnabled)action=()=>GuideAction(1);
        }else if(count==0){
            step=access?3:2;title=access?"为所选 AI 开通会话":"选择要接入的 AI";
            desc=access?"点「管理」登录并授权所选 AI，各应用可独立使用。":"点击应用旁的「管理」完成登录和授权。Cursor、Claude Code、DSH 和 WorkBuddy 需先允许手机管理。";
            label=access?"重新检测":"允许管理";
            if(access)action=Probe;else action=()=>GuideAction(2);
        }else{
            step=4;title=count+" / 5 已接入 · 手机可用";
            desc="手机点「智能体」打开已授权应用。可随时添加其他 AI，WorkBuddy 需保持电脑解锁。";
            label=access?"权限设置":"允许管理";
            action=()=>GuideAction(2);
        }
        guideIntro.Text=title;guideHelp.Text=desc;
        guideNext.Content=label;guideNext.Tag=action;guideNext.IsEnabled=!busy&&action!=null;
        for(int k=0;k<3;k++){
            bool done=k+1<step;
            stages[k].Foreground=Paint(done?Green:k+1==step?Accent:Muted);
            stages[k].Text=(done?"✓  ":"0"+(k+1)+"  ")+new[]{"绑定手机","选择 AI","授权会话"}[k];
        }
    }
    void DrawGuide(){
        if(guideIntro==null)return;
        bool service=state!=null&&!Flag(state,"starting"),paired=service&&Flag(state,"paired"),all=paired&&Flag(state,"allProjects"),access=paired&&Flag(state,"agentAccess");
        bool synced=service&&!Flag(state,"restoring");
        bool linked=access&&Flag(state,"workbuddyAccess");
        string wb=Check("workbuddyApp");
        bool codex=service&&Flag(state,"codexReady")&&Check("codex")=="ready",cursor=Check("cursor")=="ready";
        bool cursorGrant=access&&Flag(state,"cursorAccess");
        bool sharedCodex=paired&&codex&&(all||(state.ContainsKey("shared")&&state["shared"] is object[]&&((object[])state["shared"]).Length>0));
        bool desktopReady=linked&&wb=="running"&&Check("workbuddy")=="ready";
        int count=(sharedCodex?1:0)+(cursor&&cursorGrant?1:0)+(desktopReady?1:0)+(access&&Flag(state,"dshAccess")?1:0)+(access&&Flag(state,"claudeAccess")?1:0);

        recheck.IsEnabled=!probing&&state!=null;recheck.Content=probing?"正在检测…":"重新检测";
        Step(1,paired?"已绑定":"待绑定",paired?"已绑定一台手机":"用手机 NOVA 扫码",paired?"管理设备":"去绑定",service?"pair":null,paired);
        Step(2,access?"已开启":"未开启",access?"会话权限按应用授予":!paired?"请先绑定手机":"用于 Cursor、Claude Code、DSH 和 WorkBuddy",access?"权限设置":"允许管理",paired?"manage":null,access);
        foreach(int i in new[]{0,3,4,5,6,7}){
            if(i==3&&service&&state.ContainsKey("reviewWorkspace")&&state["reviewWorkspace"] is string){
                Step(3,"等待确认","请核对手机选择的项目路径，在 Cursor 中决定是否信任。","确认目录","workspace");continue;
            }
            if(i==7){
                string db=Check("doubaoApp");
                Step(i,db=="running"?"运行中":db=="missing"?"未安装":db=="stopped"?"未启动":"检测中","可检测和启动桌面应用，暂不支持读写原会话。",db=="missing"?"官网下载":db=="stopped"?"启动应用":"重新检测",db=="missing"?"website":db=="stopped"?"doubaoLaunch":"probeDsh",db=="running");
                continue;
            }
            if(i==6){
                bool installed=service&&Flag(state,"claudeInstalled"),grant=access&&Flag(state,"claudeAccess");
                Step(i,!installed?"未检测到":grant?"已授权":"待授权",!installed?"兼容本机 Claude Code，需要单独配置 ACP 适配器。":"使用电脑上的 Claude Code，按需启动。",!installed?"适配说明":grant?"重新检测":!paired?"去绑定":!access?"允许管理":"授权接入",!service?null:!installed?"website":grant?"probeDsh":!paired?"pair":!access?"manage":"claudeGrant",grant);
                continue;
            }
            if(i==5){
                bool installed=service&&Flag(state,"dshInstalled"),grant=access&&Flag(state,"dshAccess");
                Step(i,!installed?"未检测到":grant?"已授权":"待授权",!installed?"需要安装 NOVA 专用的 DeepSeek Harness 命令行组件。":grant?"由手机按需启动，使用本机 DSH 配置。":"按需启动 DeepSeek Harness，使用本机模型和账号。",!installed?"安装说明":grant?"重新检测":!paired?"去绑定":!access?"允许管理":"授权接入",!service?null:!installed?"website":grant?"probeDsh":!paired?"pair":!access?"manage":"dshGrant",grant);
                continue;
            }
            if(ShowJob(i))continue;
            if(diagnostics==null){Step(i,"检测中","正在检查本机应用与账号。","请稍候",null);continue;}
            string app=Check(appIds[i]+"App");
            if(i==0&&codex){
                Step(i,sharedCodex?"已授权":"已登录",sharedCodex?"在手机「会话」中使用 Codex。":paired?"请确认授权，让手机打开电脑上的 Codex 会话。":"绑定手机后即可授权使用 Codex。",sharedCodex?"重新验证":paired?"授权接入":"去绑定",!synced?null:sharedCodex?"connect":paired?"codexGrant":"pair",sharedCodex);
            }else if(i==3&&cursor){
                Step(i,cursorGrant?"已授权":"已登录",cursorGrant?"手机可访问 Agent 会话和编辑器历史。":"授权后可续聊 Agent 会话，首次操作项目需确认信任。",cursorGrant?"重新验证":!paired?"去绑定":access?"授权接入":"允许管理",cursorGrant?"connect":!paired?"pair":access?"cursorGrant":"manage",cursorGrant);
            }else if(i==3&&(Flag(diagnostics,"pending")||Check("cursor")=="login")){
                Step(i,"需要登录","还需单独登录 Cursor Agent。浏览器可能显示 Grok Build，确认后自动检查。","连接账号","connect");
            }else if(app=="missing"){
                Step(i,"未安装","点击安装，按系统提示完成后登录自己的账号。","安装并接入",i==4&&access&&!linked?"installAuthorize":"install");
            }else if(i==4){
                bool verified=Job(4)!=null&&object.Equals(Job(4)["phase"],"ready")&&wb=="running";
                if(linked)Step(i,wb=="stopped"?"未运行":desktopReady?"桌面可用":"等待窗口",desktopReady?"仅支持解锁时操作桌面会话，工具权限在电脑确认。":"已授权。请打开 WorkBuddy 主窗口和任务侧栏，保持电脑解锁。",wb=="stopped"?"启动并验证":"验证连接","connect",desktopReady);
                else if(access)Step(i,"待授权","允许已绑定手机查看和操作桌面会话。需要电脑解锁。","授权接入","authorize");
                else Step(i,verified?"窗口已验证":"桌面模式","可续聊电脑任务，需要桌面解锁。先绑定手机并允许手机管理。",paired?"手机管理":"去绑定",service?(paired?"manage":"pair"):null);
            }else if(i==3&&Check("cursor")=="missing"){
                Step(i,"等待组件","打开 Cursor 并等待 Agent 组件。若未就绪，请更新 Cursor。","启动并检测","connect");
            }else{
                Step(i,app=="stopped"?"已安装":"待连接","自动检查本机账号和会话。未登录时请在官方窗口完成。","一键接入","connect");
            }
        }
        foreach(int i in new[]{0,3,4,5,6,7})disconnects[i].IsEnabled=Grant(i)!=null&&!acting;
        if(page==2)DrawDetail();
        NextStep(service,paired,access,count);
    }
    void GuideAction(int i){
        if(state==null||acting)return;
        string command=commands[i],id=appIds[i];
        var current=state;
        switch(command){
            case "workspace":ConfirmWorkspace();break;
            case "pair":guidePairing=!Flag(state,"paired");Navigate(1);break;
            case "manage":
                if(Flag(state,"agentAccess"))Navigate(3);
                else ManageAgents(true);
                break;
            case "doubaoLaunch":Act("setup/launch/doubao");break;
            case "claudeGrant":
                if(Dialog(win,"允许手机使用 Claude Code？","已绑定手机可通过本机 ACP 适配器查看和恢复会话、在共享项目中创建任务、切换模型并审批操作。服务可能计费，授权持续到断开。","允许连接","取消")==1&&state==current)
                    Act("claude/enable/"+current["accessRevision"]);
                break;
            case "probeDsh":Probe();break;
            case "dshGrant":
                if(Dialog(win,"允许手机使用 DeepSeek Harness？","已绑定手机可查看和恢复 DSH 会话、在已授权项目中创建任务、切换模型并审批操作。模型服务可能计费，授权持续到断开。","允许连接","取消")==1&&state==current)
                    Act("dsh/enable/"+current["accessRevision"]);
                break;
            case "cursorGrant":CursorGrant(true);break;
            case "codexGrant":AllowCodex();break;
            case "website":
                string url=i==7?"https://www.doubao.com/work":i==6?"https://github.com/agentclientprotocol/claude-agent-acp":i==5?"https://github.com/deepseek-ai/deepseek-harness":i==0?"https://openai.com/codex/":i==3?"https://cursor.com/download":"https://www.workbuddy.cn/";
                try{Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}
                catch{guideFoot.Text="请在浏览器打开 "+url;}
                break;
            case "retry":
                if(i==4&&Flag(state,"agentAccess")&&!Flag(state,"workbuddyAccess"))goto case "authorize";
                Act("setup/connect/"+id);break;
            case "installAuthorize":case "authorize":
                if(!current.ContainsKey("accessRevision"))return;
                bool install=command=="installAuthorize";
                if(Dialog(win,install?"安装并接入 WorkBuddy？":"允许手机操作 WorkBuddy？",(install?"将通过 WinGet 安装 WorkBuddy。":"")+"已绑定手机可查看任务和消息、切换窗口、新建任务并发送文字。仅在电脑解锁时可用。验证通过后持续有效，可随时断开。",install?"安装并授权":"允许连接")==1&&state!=null&&object.Equals(state["token"],current["token"]))
                    Act((install?"setup/install-authorize/workbuddy/":"setup/authorize/workbuddy/")+current["accessRevision"]);
                break;
            case "cancel":case "install":case "connect":Act("setup/"+command+"/"+id);break;
        }
    }
    async void Probe(){
        if(probing||state==null||quitting)return;
        probing=true;DrawGuide();
        var current=state;string snapshot=lastJobs;
        try{
            var result=await Task.Run(()=>Post("setup/check",(string)current["token"]));
            if(state==null||!object.Equals(state["token"],current["token"]))return;
            diagnostics=result;
            guideFoot.Text="最近检测  "+DateTime.Now.ToString("HH:mm:ss")+"    ·    账号由官方应用验证，NOVA 不保存登录密码。";
        }catch{guideFoot.Text="检测失败，请稍后重新检测。";diagnostics=null;}
        finally{probing=false;nextProbe=DateTime.UtcNow.AddSeconds(snapshot!=lastJobs?1:diagnostics==null?6:30);DrawGuide();}
    }
    void CursorGrant(bool on){
        var s=state;
        if(s==null||!s.ContainsKey("accessRevision"))return;
        if(Dialog(win,on?"允许手机操作 Cursor？":"断开 Cursor？",on?"允许已绑定手机读取本机 Cursor 项目与历史、发送任务和审批 Agent 操作。不会共享其他 AI 的会话。":"将终止手机上的 Cursor 操作，其他 AI 不受影响。",on?"允许连接":"断开")==1&&state!=null&&object.Equals(state["token"],s["token"]))
            Act((on?"cursor/enable/":"cursor/disable/")+s["accessRevision"]);
    }
    void ManageAgents(bool on){
        if(Dialog(win,on?"允许手机管理智能体？":"停止手机管理智能体？",on?"允许已绑定手机查看应用状态并启动已支持的桌面应用。会话内容仍需在接入中心按应用单独授权。":"Cursor、Claude Code、DSH 和 WorkBuddy 会话授权会同时关闭。正在处理的 Cursor 任务可能中断。Codex 授权不受影响。",on?"允许访问":"停止管理")==1)Act(on?"agents/enable":"agents/disable");
    }

    void Settings(){
        var p=new StackPanel();
        Place(body,new ScrollViewer{Content=p,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        var settings=new StackPanel();
        Place(p,Box(settings,Card,16,24));
        Place(settings,Text("启动和关闭",17,Ink,true));
        automatic=Place(settings,Switch("登录 Windows 后自动启动",Enabled(),Auto),0,22);
        Place(settings,Text("登录后在托盘运行，锁屏不影响连接。睡眠、关机或注销会导致手机离线。",12,Muted),0,10,0,24);
        Place(settings,Text("点击窗口关闭按钮时",14,Ink,true));
        var choices=Place(settings,Row(),0,14);
        string[] values={"ask","tray","quit"},names={"每次询问","最小化到托盘","退出程序"};
        var buttons=new Button[3];
        Action draw=delegate{for(int i=0;i<3;i++){buttons[i].Background=Paint(values[i]==mode?"#284869":"#1B2B43");buttons[i].Foreground=Paint(values[i]==mode?Accent:Muted);}};
        for(int i=0;i<3;i++){int n=i;buttons[i]=Place(choices,Btn(names[i],()=>{Save(values[n]);draw();},126),0,0,10);}
        draw();
        var agents=new StackPanel();
        Place(p,Box(agents,Card,16,18),0,14);
        var line=Place(agents,new Grid());
        agentSwitch=Place(line,Switch("允许手机管理智能体",false,on=>{
            agentSwitch.IsChecked=!on;
            ManageAgents(on);
        }));
        agentSwitch.HorizontalAlignment=HorizontalAlignment.Left;
        agentSwitch.IsEnabled=false;
        Place(line,Btn("智能体接入中心",()=>Navigate(4),156)).HorizontalAlignment=HorizontalAlignment.Right;
        Place(agents,Text("可启动应用。会话按应用授权，关闭后不影响 Codex。",12,Muted),0,8);
        projectSwitch=Place(agents,Switch("允许手机管理项目",false,on=>{
            projectSwitch.IsChecked=!on;
            var current=state;
            if(current==null||!current.ContainsKey("folderConsent"))return;
            if(Dialog(win,on?"允许手机管理项目？":"关闭手机项目管理？",on?"允许已绑定的手机浏览电脑各盘的文件夹、选择或新建目录，供已授权的 AI 使用。不会自动信任目录或授权任何 AI。":"清除 NOVA 保存的项目列表，停止浏览和新建文件夹。电脑文件和各 AI 已有的会话不受影响。",on?"允许访问":"确认关闭","取消",null,110)==1)
                Act((on?"projects/enable/":"projects/disable/")+current["folderConsent"]);
        }),0,16);
        projectSwitch.IsEnabled=false;
        Place(agents,Text("浏览电脑各盘、选择或新建文件夹。项目权限独立于各款 AI。",12,Muted),0,8);
        var version=new StackPanel();
        Place(p,Box(version,Card,16,24),0,16);
        Place(version,Text("NOVA Community   /   "+Version,16,Ink,true));
        var hint=Place(version,Text("NOVA 独立连接手机，各款 AI 均可单独接入。手机与电脑使用独立的配对密钥，中转仅传输加密内容。请在更换手机前解除绑定。",13,Muted),0,12);hint.TextWrapping=TextWrapping.Wrap;hint.LineHeight=23;
        Place(version,Btn("停止服务并退出",()=>Quit(true),142,"#39273A",Red),0,12).HorizontalAlignment=HorizontalAlignment.Left;
    }
    async void Act(string path){
        if(acting||state==null)return;
        acting=true;
        var s=state;
        try{
            await Task.Run(()=>Post(path,(string)s["token"]));
            if(path.StartsWith("setup/"))nextProbe=DateTime.MinValue;
            Poll();
        }catch(Exception ex){
            if(path.StartsWith("workbuddy/accept/")||path=="workbuddy/enable"){

                Dialog(win,"未能连接 WorkBuddy","请打开并登录 WorkBuddy，展开任务侧栏并关闭弹窗。保持电脑解锁，然后在手机重试。","知道了",null);
            }else Dialog(win,"操作未完成",ex.Message,"知道了",null);
        }
        finally{acting=false;DrawGuide();}
    }
    static void SetImage(Image image,string uri){
        if(string.IsNullOrEmpty(uri)){image.Source=null;return;}
        var b=new BitmapImage();
        using(var stream=new MemoryStream(Convert.FromBase64String(uri.Substring(uri.IndexOf(',')+1)))){
            b.BeginInit();b.CacheOption=BitmapCacheOption.OnLoad;b.StreamSource=stream;b.EndInit();
        }
        image.Source=b;
    }
    static string Last(Data data){
        if(!data.ContainsKey("lastPhoneRequest")||Convert.ToInt64(data["lastPhoneRequest"])==0)return "等待手机连接";
        var t=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(Convert.ToInt64(data["lastPhoneRequest"])).ToLocalTime();
        return t.ToString(t.Date==DateTime.Today?"今天  HH:mm:ss":"MM-dd  HH:mm");
    }
    string lastConnectionRequest="";
    void ReviewPhoneConnection(Data s){
        string ticket=s.ContainsKey("workbuddyRequest")?s["workbuddyRequest"] as string:null;
        Guid parsed;
        if(acting||!win.IsEnabled||!Guid.TryParse(ticket,out parsed)||ticket==lastConnectionRequest)return;
        lastConnectionRequest=ticket;
        Show();
        Navigate(4);
        var shown=DateTime.UtcNow;
        bool ok=Dialog(win,"允许手机连接 WorkBuddy？","已绑定手机请求查看任务、切换会话和发送文字。请先登录 WorkBuddy。使用时需保持电脑解锁。确认后持续有效，可在接入中心里关闭。","允许连接","拒绝",null,110)==1;
        if(DateTime.UtcNow.Subtract(shown).TotalSeconds<110)Act("workbuddy/"+(ok?"accept/":"deny/")+ticket);
    }
    void Apply(Data s){
        state=s;
        bool ready=s!=null&&!Flag(s,"starting"),paired=ready&&Flag(s,"paired"),all=ready&&Flag(s,"allProjects");
        if(guidePairing&&page!=1)guidePairing=false;
        if(guidePairing&&paired){guidePairing=false;Navigate(4);}
        if(initialGuide&&s!=null){
            bool needsShare=ready&&paired&&!all&&!Flag(s,"agentAccess")&&s.ContainsKey("shared")&&((object[])s["shared"]).Length==0;
            if(ready)initialGuide=false;
            if((ready&&!paired||needsShare||!ready&&DateTime.UtcNow>connectingSince.AddSeconds(4))&&page==0)Navigate(4);
        }
        if(page==4||page==2){
            DrawGuide();
            var updates=new System.Text.StringBuilder();
            foreach(int i in new[]{0,3,4,5,6,7}){
                var job=Job(i);
                if(job!=null)updates.Append(appIds[i]).Append(job["phase"]);
            }
            if(lastJobs!=updates.ToString()){lastJobs=updates.ToString();nextProbe=DateTime.MinValue;}
            if(win.IsVisible&&DateTime.UtcNow>=nextProbe)Probe();
        }
        projectSwitch.IsEnabled=paired&&!acting;
        projectSwitch.IsChecked=ready&&Flag(s,"projectAccess");
        agentSwitch.IsEnabled=paired;
        agentSwitch.IsChecked=ready&&Flag(s,"agentAccess");
        bool online=ready&&Flag(s,"online");
        currentStatus=String.IsNullOrEmpty(Environment.GetEnvironmentVariable("NOVA_COMMUNITY_RELAY"))?"请配置自建中转":!ready?"正在启动":Flag(s,"standby")?"等待绑定":online?"电脑在线":"连接中转中";
        status.Text="●  "+currentStatus;status.Foreground=Paint(online?Green:Accent);
        tray.Text=Caption+" · "+currentStatus;
        connection.Text=!ready?(s==null?"正在连接本机服务…":(string)s["message"]):paired?"手机已绑定   ·   "+(online?"加密连接已就绪":"正在恢复连接"):"绑定手机，随时接续这台电脑上的任务";
        connection.ToolTip=connection.Text;
        bindButton.Content=paired?"管理手机":"绑定手机";
        int grantCount=0;
        foreach(int i in new[]{0,3,4,5,6,7}){
            bool granted=ready&&Grant(i)!=null;
            if(granted)grantCount++;
            dashStatus[i].Text=i==7?"仅启动":granted?"已授权":"未授权";
            dashStatus[i].Foreground=Paint(granted?Green:Muted);
            dashDisconnects[i].IsEnabled=granted&&!acting;
        }
        agentSummary.Text=grantCount+" / 5";
        invite.IsEnabled=ready;
        if(!ready){unlink.IsEnabled=false;phoneQR.Source=null;lastQR="";pairInfo.Text=connection.Text;pairInfo.ToolTip=connection.Text;return;}
        unlink.IsEnabled=true;
        phoneTime.Text=Last(s);
        if(downloadQR.Source==null)SetImage(downloadQR,(string)s["downloadQR"]);
        var qr=s["qr"] as string;
        if(qr!=lastQR){SetImage(phoneQR,qr);lastQR=qr;}
        bool code=!string.IsNullOrEmpty(qr);
        ((Border)phoneQR.Parent).Visibility=code?Visibility.Visible:Visibility.Collapsed;
        var mark=(TextBlock)phoneQR.Tag;mark.Visibility=code?Visibility.Collapsed:Visibility.Visible;
        mark.Text=paired?"\uE73E":"\uED14";mark.Foreground=Paint(paired?Green:Accent);
        invite.Visibility=paired||code?Visibility.Collapsed:Visibility.Visible;
        unlink.Visibility=paired?Visibility.Visible:Visibility.Collapsed;
        pairTitle.Text=paired?"已绑定手机":code?"请使用手机扫码":"等待绑定";
        var expires=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(Convert.ToInt64(s["expires"]));
        pairInfo.Text=paired?Last(s):code?Math.Max(0,(int)(expires-DateTime.UtcNow).TotalSeconds)+" 秒后过期":"请勿向他人展示绑定码";
        pairInfo.ToolTip=null;
        if(ready&&paired&&Flag(s,"agentAccess"))ReviewPhoneConnection(s);
    }
    async void Poll(){
        if(checking||quitting)return;
        checking=true;
        try{
            var s=await Task.Run(()=>State());
            if(quitting)return;
            if(s==null){
                if(supervisor==null||(supervisor.HasExited&&++misses>=5)){Launch();misses=0;}
            }else{misses=0;}
            Apply(s);
            timer.Interval=TimeSpan.FromMilliseconds(win.IsVisible?1200:3800);
        }catch(Exception ex){connection.Text="请检查本机服务和安装目录";connection.ToolTip=ex.Message;}
        finally{checking=false;}
    }
}
