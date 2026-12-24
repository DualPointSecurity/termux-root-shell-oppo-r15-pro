package android.webkit;
import android.content.Context;
import android.view.View;
public class WebView extends View {
  public WebView(Context c) {}
  public WebSettings getSettings() { return null; }
  public void setWebViewClient(WebViewClient c) {}
  public void addJavascriptInterface(Object o, String name) {}
  public void loadUrl(String url) {}
  public boolean canGoBack() { return false; }
  public void goBack() {}
}
