package android.net;
public class LocalSocketAddress {
  public enum Namespace { FILESYSTEM, ABSTRACT, RESERVED }
  public LocalSocketAddress(String name, Namespace ns) {}
}
