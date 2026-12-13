package com.transhare.wifi;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.*;
// Compile alongside Mesh.java, DirectWire.java and VoicePacket.java with javac -encoding UTF-8.
// The BLE links use a byte stream over loopback. Wi-Fi paths use real TCP/UDP sockets.
class CheckMesh implements Mesh.Events {
 final Mesh m;
 volatile int wifi, ble, texts, audio;
 final Set<String> names=ConcurrentHashMap.newKeySet();
 CheckMesh(int i){m=new Mesh("User"+i,"TCP",this); m.tune(0);}
 public void links(int w,int b,String mode){wifi=w;ble=b;}
 public void member(String id,String alias,int chan,int hops){names.add(alias);}
 public void text(String id,String alias,String data){texts++;}
 public void audio(long source,String alias,byte[]data){audio++;}
 public void dropped(boolean bridge){}
 void start(Socket s,boolean host,String mode)throws Exception{
 DirectWire wire=mode.equals("BLE")?new DirectWire(s::close,s.getInputStream(),s.getOutputStream(),m):new DirectWire(s,m);
 Thread t=new Thread(()->wire.run(m.id,host,mode));t.setDaemon(true);t.start();
 }
 void link(CheckMesh other,String mode)throws Exception{
 try(ServerSocket ss=new ServerSocket(0,1,InetAddress.getLoopbackAddress())){
 Socket s=new Socket(ss.getInetAddress(),ss.getLocalPort());
 start(ss.accept(),true,mode);other.start(s,false,mode);}
 }
 static void waitFor(BooleanSupplier ok,String why)throws Exception{
 for(int i=0;i<200;i++){if(ok.getAsBoolean())return; Thread.sleep(25);}
 throw new AssertionError(why);}
 public static void main(String[] args)throws Exception{
 CheckMesh[] p=new CheckMesh[11];
 for(int i=0;i<p.length;i++)p[i]=new CheckMesh(i);
 for(int i=1;i<=8;i++)p[0].link(p[i],i==7?"TCP":"Híbrido");
 p[9].link(p[10],"UDP");
 p[1].link(p[9],"BLE");
 waitFor(()->p[0].wifi==8,"clients");
 for(int k=0;k<4;k++){Thread.sleep(150);for(CheckMesh a:p)a.m.tick();}
 waitFor(()->Arrays.stream(p).allMatch(a->a.names.size()==10),"roster");
 p[8].m.send(Mesh.TEXT,new byte[]{1});
 waitFor(()->p[10].texts==1,"4 hops");
 if(!p[2].m.reachable(p[10].m.id))throw new AssertionError("existing route");
 p[2].link(p[10],"BLE");
 p[3].m.tune(1);Thread.sleep(300);
 p[8].m.send(Mesh.TEXT,new byte[]{1});p[8].m.send(Mesh.VOICE,new byte[]{1});
 waitFor(()->p[7].audio==1 && p[10].audio==1 && p[10].texts==2,"voice");
 Thread.sleep(700);
 for(int i=0;i<p.length;i++)if(p[i].texts!=(i==8?0:2)||p[i].audio!=(i==8||i==3?0:1))throw new AssertionError("duplicates/channel "+i);
 if(p[2].ble!=0 || p[10].ble!=0)throw new AssertionError("redundant BLE link");
 p[8].m.close();waitFor(()->p[0].wifi==7,"leave");
 p[10].m.send(Mesh.TEXT,new byte[]{2});waitFor(()->p[7].texts==3,"survivors");
 p[1].m.close();
 waitFor(()->p[9].ble==0,"bridge lost");
 for(int k=0;k<14;k++){
   for(CheckMesh a:p)a.m.tick();
   Thread.sleep(1000);
 }
 if(p[2].m.reachable(p[10].m.id))throw new AssertionError("stale route");
 p[2].link(p[10],"BLE");
 waitFor(()->p[2].ble==1 && p[10].ble==1,"new bridge");
 for(int k=0;k<3;k++){for(CheckMesh a:p)a.m.tick();Thread.sleep(150);}
 p[10].m.send(Mesh.TEXT,new byte[]{3});
 waitFor(()->p[7].texts==4,"rerouted text");
 byte[] prev=new byte[70],cur=new byte[53];cur[2]=9;prev[0]=42;
 byte[] data=VoicePacket.protect(cur,prev);
 if(!Arrays.deepEquals(VoicePacket.unpack(data,data.length),new byte[][]{prev,cur}))throw new AssertionError("loss");
 for(CheckMesh a:p)a.m.close();
 System.out.println("PASS: 8 guests, 11 nodes, 4 hops, TCP, UDP, hybrid, simulated BLE duplicate prevention and rerouting, no duplicates, audio channel, departure, packet recovery");}
}
