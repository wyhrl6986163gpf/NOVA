using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Markup;
using System.Windows.Shell;
using System.Windows.Shapes;
using System.Windows.Interop;
using System.Runtime.InteropServices;
using System.Reflection;

[assembly:AssemblyCompany("极艺贝")]
[assembly:AssemblyProduct("NOVA Community")]
[assembly:AssemblyVersion("2.28.0.0")]
internal class Design {
    public const string Version="2.28.0", Ink="#F3F6FF", Muted="#9CAEC9", Accent="#8DE8FF", Green="#69E6C5", Violet="#B0A4FF", Card="#121D31", Base="#0A1120", Line="#25324B", Red="#FFA5AF";
    public static SolidColorBrush Paint(string hex) {
        var b=new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex)); b.Freeze(); return b;
    }
    public static TextBlock Text(string value,double size=14,string color=Ink,bool bold=false) {
        return new TextBlock{Text=value,FontSize=size,Foreground=Paint(color),FontWeight=bold?FontWeights.SemiBold:FontWeights.Normal,VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
    }
    public static T Place<T>(Panel parent,T item,double left=0,double top=0,double right=0,double bottom=0) where T:FrameworkElement {
        item.Margin=new Thickness(left,top,right,bottom);parent.Children.Add(item);return item;
    }
    public static Border Box(UIElement content,string color=Card,int radius=16,int pad=0) {
        return new Border{Background=Paint(color),CornerRadius=new CornerRadius(radius),Child=content,Padding=new Thickness(pad)};
    }
    public static StackPanel Row(){return new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};}
    public static Grid Columns(double left,double right){
        var p=new Grid();
        foreach(double w in new[]{left,right})p.ColumnDefinitions.Add(new ColumnDefinition{Width=w==0?new GridLength(1,GridUnitType.Star):new GridLength(w)});
        return p;
    }
    public static T Second<T>(T e) where T:UIElement { Grid.SetColumn(e,1);return e; }
    static readonly ControlTemplate ButtonTemplate=(ControlTemplate)XamlReader.Parse(@"<ControlTemplate xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='Button'><Border Name='bg' Padding='{TemplateBinding Padding}' CornerRadius='9' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='1'><Grid><ContentPresenter HorizontalAlignment='{TemplateBinding HorizontalContentAlignment}' VerticalAlignment='Center'/></Grid></Border><ControlTemplate.Triggers><Trigger Property='IsMouseOver' Value='true'><Setter TargetName='bg' Property='BorderBrush' Value='#747FCFFF'/><Setter TargetName='bg' Property='Opacity' Value='0.86'/></Trigger><Trigger Property='IsPressed' Value='true'><Setter TargetName='bg' Property='Opacity' Value='0.65'/></Trigger><Trigger Property='IsKeyboardFocused' Value='true'><Setter TargetName='bg' Property='BorderBrush' Value='#ABDEFF'/></Trigger><Trigger Property='IsEnabled' Value='false'><Setter TargetName='bg' Property='Opacity' Value='0.48'/></Trigger></ControlTemplate.Triggers></ControlTemplate>");
    public static Button Btn(string title,Action action,double width=0,string background="#22324C",string fg=Ink,double height=38){
        var b=new Button{Content=title,Padding=new Thickness(10,0,10,0),FontSize=13,Height=height,Cursor=Cursors.Hand,Template=ButtonTemplate,Foreground=Paint(fg),Background=Paint(background),BorderBrush=Brushes.Transparent,FontWeight=FontWeights.Medium};
        if(width>0)b.Width=width;
        if(action!=null)b.Click+=delegate{action();};
        return b;
    }
    public static Button Primary(string title,Action action,int width=132){
        var b=Btn(title,action,width,Accent,Base,42);
        b.Background=new LinearGradientBrush(Paint("#8EEBFA").Color,Paint("#ADBBFF").Color,14);
        b.FontWeight=FontWeights.SemiBold;return b;
    }
    public static CheckBox Switch(string label, bool enabled,Action<bool> change=null){
        var b=new CheckBox{Content=label,Foreground=Paint(Ink),IsChecked=enabled,Cursor=Cursors.Hand,VerticalAlignment=VerticalAlignment.Center,FontSize=13};
        b.Template=(ControlTemplate)XamlReader.Parse(@"<ControlTemplate xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='CheckBox'><StackPanel Orientation='Horizontal' Background='Transparent'><Border x:Name='bar' Width='36' Height='21' Background='#394765' CornerRadius='11'><Ellipse x:Name='knob' Height='15' Width='15' Fill='#DBE5FA' Margin='3' HorizontalAlignment='Left'/></Border><ContentPresenter Margin='10,0,0,0' VerticalAlignment='Center'/></StackPanel><ControlTemplate.Triggers><Trigger Property='IsChecked' Value='True'><Setter TargetName='bar' Property='Background' Value='#80E2FC'/><Setter TargetName='knob' Property='Fill' Value='#10213A'/><Setter TargetName='knob' Property='HorizontalAlignment' Value='Right'/></Trigger><Trigger Property='IsKeyboardFocused' Value='true'><Setter TargetName='bar' Property='BorderBrush' Value='#EBF5FF'/><Setter TargetName='bar' Property='BorderThickness' Value='1'/></Trigger></ControlTemplate.Triggers></ControlTemplate>");
        if(change!=null)b.Click+=delegate{change(b.IsChecked==true);};
        return b;
    }
    public static StackPanel Logo() {
        var row=Row();var c=Place(row,new Canvas{Width=40,Height=40});
        c.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse("M1,32 L12,6 H19 L7,32 Z M13,18 L16,11 L26,31 H19 Z"),Fill=Paint(Accent)});
        c.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse("M21,7 H28 L32,16 L29,23 Z M23,33 L35,7 H40 L30,33 Z"),Fill=Paint(Violet)});
        var brand=Place(row,Text("NOVA",22,Ink,true),10); brand.FontFamily=new FontFamily("Segoe UI");
        return row;
    }
    public static TextBlock Glyph(string glyph,int size=16,string color=Muted){
        var t=Text(glyph,size,color);t.FontFamily=new FontFamily("Segoe MDL2 Assets");return t;
    }
    public static Button Tool(string glyph,string label,Action action){
        var b=Btn("",action,34,"#00000000",Ink,32);b.Padding=new Thickness(0);b.Content=Glyph(glyph,13,Ink);b.ToolTip=label;
        System.Windows.Automation.AutomationProperties.SetName(b,label);return b;
    }
    [DllImport("dwmapi.dll")]static extern int DwmSetWindowAttribute(IntPtr hwnd,int attr,ref int value,int size);
    public static Window Shell(string title,int width,int height,Grid inside,bool resizable=false) {
        var w=new Window{Title=title,Width=width,Height=height,WindowStyle=WindowStyle.None,WindowStartupLocation=WindowStartupLocation.CenterScreen,Background=Paint(Base),Foreground=Paint(Ink),FontFamily=new FontFamily("Microsoft YaHei UI"),FontSize=14,UseLayoutRounding=true,SnapsToDevicePixels=true,ResizeMode=resizable?ResizeMode.CanResize:ResizeMode.NoResize};
        WindowChrome.SetWindowChrome(w,new WindowChrome{CaptionHeight=0,UseAeroCaptionButtons=false,GlassFrameThickness=new Thickness(0),ResizeBorderThickness=new Thickness(resizable?5:0),CornerRadius=new CornerRadius(12)});
        var frame=Box(inside,Base,10);frame.BorderBrush=Paint(Line);frame.BorderThickness=new Thickness(1);w.Content=frame;
        w.SourceInitialized+=delegate{int rounded=2;DwmSetWindowAttribute(new WindowInteropHelper(w).Handle,33,ref rounded,4);};
        w.StateChanged+=delegate{frame.Padding=new Thickness(w.WindowState==WindowState.Maximized?8:0);};
        return w;
    }
    public static void Drag(Window w,FrameworkElement el,bool maximize=false) {
        el.MouseLeftButtonDown+=(s,e)=>{if(e.LeftButton!=MouseButtonState.Pressed)return;
            if(maximize&&e.ClickCount==2)Maximize(w);else w.DragMove();};
    }
    public static void Maximize(Window w){w.WindowState=w.WindowState==WindowState.Maximized?WindowState.Normal:WindowState.Maximized;}
    public static int Dialog(Window owner,string title,string body,string action="确定",string cancel="取消",CheckBox option=null,int expiresSeconds=0) {
        var g=new Grid();var w=Shell("NOVA · "+title,440,option==null?240:266,g);
        if(owner!=null && owner.IsVisible){w.Owner=owner;w.WindowStartupLocation=WindowStartupLocation.CenterOwner;}
        Drag(w,g);g.Background=Paint("#111C30");
        var panel=Place(g,new StackPanel(),26,24,26);
        Place(panel,Text(title,19,Ink,true));
        var desc=Place(panel,Text(body,13,Muted),0,13);desc.TextWrapping=TextWrapping.Wrap;desc.LineHeight=22;
        int result=0;
        var bottom=Place(g,new StackPanel{VerticalAlignment=VerticalAlignment.Bottom},26,0,26,24);
        if(option!=null)Place(bottom,option,0,0,0,18);
        var buttons=Place(bottom,Row());buttons.HorizontalAlignment=HorizontalAlignment.Right;
        if(cancel!=null)Place(buttons,Btn(cancel,delegate{result=2;w.Close();},115),0,0,10);
        Place(buttons,Primary(action,delegate{result=1;w.Close();},128));
        var x=Place(g,Tool("\uE8BB","关闭",()=>w.Close()),0,12,12);x.VerticalAlignment=VerticalAlignment.Top;x.HorizontalAlignment=HorizontalAlignment.Right;
        if(expiresSeconds>0){
            var lifetime=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(expiresSeconds)};
            lifetime.Tick+=delegate{lifetime.Stop();w.Close();};
            w.Closed+=delegate{lifetime.Stop();};
            lifetime.Start();
        }
        w.KeyDown+=(s,e)=>{if(e.Key==Key.Escape)w.Close();};w.ShowDialog();return result;
    }
    // Draw the orbital mark as native vectors at the display's scale.
    public static FrameworkElement Orbit() {
        var c=new Canvas{Width=370,Height=216,ClipToBounds=true,IsHitTestVisible=false};
        var random=new Random(26);
        Action<double,double,double,double,Brush,Brush,double> oval=(x,y,w,h,fill,line,angle)=>{
            var a=new Ellipse{Width=w,Height=h,Fill=fill,Stroke=line,StrokeThickness=1,RenderTransformOrigin=new Point(.5,.5),RenderTransform=new RotateTransform(angle)};
            Canvas.SetLeft(a,x-w/2);Canvas.SetTop(a,y-h/2);c.Children.Add(a);
        };
        Func<string,Brush> glow=hex=>new RadialGradientBrush(Paint(hex).Color,Paint("#001A3168").Color);
        oval(195,107,371,296,glow("#C04947B6"),null,0);
        for(int i=0;i<122;i++){var d=random.NextDouble()*2;oval(random.Next(370),random.Next(216),d,d,Paint("#81A6CEFF"),null,0);}
        for(int i=0;i<5;i++)oval(194,107,196+29*i,64+i*9,null,Paint(i%2==0?"#645ACFFF":"#529489FF"),-16);
        oval(194,107,148,148,glow("#FF7D8AFF"),Paint("#C0ACBFFF"),0);
        for(int i=0;i<10;i++)oval(194,107,148,26+12*i,null,Paint("#626BEFFF"),i*19);
        for(int i=0;i<4;i++)oval(194,107,171,62+i*20,null,Paint("#6998CCFD"),-25+i*35);
        oval(194,107,85,85,glow("#FF9DFFFF"),null,0);oval(194,107,36,36,glow("#FFFFFFFF"),null,0);
        for(int i=0;i<14;i++){
            double t=i*2.4, a=i%2==0?156:75,b=i%2==0?50:75;
            double x=194+a*Math.Cos(t)*.96+b*Math.Sin(t)*.276,y=107-a*Math.Cos(t)*.276+b*Math.Sin(t)*.96;
            oval(x,y,20,20,glow(i%3==0?"#FD68EBFF":"#FFC88BFF"),null,0);
            oval(x,y,4,4,Brushes.White,null,0);
        }
        return c;
    }
}
