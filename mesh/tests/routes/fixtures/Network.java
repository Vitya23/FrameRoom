package android.net;
public class Network{public int bound;public boolean deny;
 public void bindSocket(java.net.DatagramSocket s)throws java.io.IOException{
     if(s.isConnected())throw new java.io.IOException();
     if(deny)throw new SecurityException();
     bound++;
 }
 public void bindSocket(java.net.Socket s)throws java.io.IOException{
     if(s.isConnected())throw new java.io.IOException();
     if(deny)throw new SecurityException();
     bound++;
 }}
