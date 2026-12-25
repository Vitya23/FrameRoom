package app.frameroom.mobile;

import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.*;
import java.util.Base64;
import javax.net.ssl.*;

// All fields come from a short-lived QR shown on the user's own PC.
// No DNS, trust store modification, certificate exception or cleartext fallback.
final class Pair {
    final InetAddress pc;
    final int port;
    private final byte[] fingerprint, ticket;
    Pair(String value) throws IOException {
        if(value==null || value.length()>160)throw new IOException();
        String[] parts=value.split("\\|",-1);
        if(parts.length!=5 || !"FR1".equals(parts[0]) || !parts[2].matches("[0-9]{1,5}"))throw new IOException();
        String[] fields=parts[1].split("\\.",-1);
        if(fields.length!=4)throw new IOException();
        byte[] ip=new byte[4];
        for(int i=0;i<4;i++){
            if(!fields[i].matches("[0-9]{1,3}") || Integer.parseInt(fields[i])>255)throw new IOException();
            ip[i]=(byte)Integer.parseInt(fields[i]);
        }
        pc=InetAddress.getByAddress(ip);
        port=Integer.parseInt(parts[2]);
        if(!pc.isSiteLocalAddress()||port<1024||port>65535)throw new IOException();
        try{
            fingerprint=Base64.getDecoder().decode(parts[3]);
            ticket=Base64.getDecoder().decode(parts[4]);
        }catch(IllegalArgumentException e){throw new IOException(e);}
        if(fingerprint.length!=32||ticket.length!=16)throw new IOException();
    }

    SSLSocket connect(Socket raw) throws IOException,GeneralSecurityException {
        raw.setTcpNoDelay(true);
        raw.connect(new InetSocketAddress(pc,port),5000);
        SSLContext ctx=SSLContext.getInstance("TLS");
        ctx.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] c,String type)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] chain,String type)throws CertificateException{
                if(chain==null||chain.length==0)throw new CertificateException();
                try{
                    byte[] actual=MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded());
                    if(!MessageDigest.isEqual(fingerprint,actual))throw new CertificateException();
                }catch(NoSuchAlgorithmException e){throw new CertificateException(e);}
            }
        }},null);
        SSLSocket tls=(SSLSocket)ctx.getSocketFactory().createSocket(raw,pc.getHostAddress(),port,true);
        tls.setEnabledProtocols(new String[]{"TLSv1.2"});
        tls.setSoTimeout(6000);
        tls.startHandshake();
        DataOutputStream out=new DataOutputStream(tls.getOutputStream());
        out.writeBytes("FRD1");out.write(ticket);out.flush();
        return tls;
    }
}
