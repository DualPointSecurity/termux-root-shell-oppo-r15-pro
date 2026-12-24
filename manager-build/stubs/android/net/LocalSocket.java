package android.net;
import java.io.*;
public class LocalSocket {
  public void connect(LocalSocketAddress a) throws IOException {}
  public void setSoTimeout(int ms) throws IOException {}
  public OutputStream getOutputStream() throws IOException { return null; }
  public InputStream getInputStream() throws IOException { return null; }
  public void close() throws IOException {}
}
