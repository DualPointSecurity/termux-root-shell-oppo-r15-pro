package com.rootsh.manager;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

public class MainActivity extends Activity {
    private WebView web;
    private RootBridge bridge;
    private FrameLayout root;
    private ViewGroup splash;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#0f1115"));
        getWindow().setNavigationBarColor(Color.parseColor("#12161d"));

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0f1115"));
        splash = new FrameLayout(this);
        splash.setBackgroundColor(Color.parseColor("#0f1115"));
        TextView label = new TextView(this);
        label.setText("Root Manager");
        label.setTextColor(Color.parseColor("#3ddc84"));
        label.setTextSize(20);
        label.setGravity(Gravity.CENTER);
        ProgressBar pb = new ProgressBar(this);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        lp.topMargin = 90;
        splash.addView(label, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        splash.addView(pb, lp);
        root.addView(splash, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(true);
        s.setDomStorageEnabled(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        bridge = new RootBridge(this, new Runnable() {
            public void run() {
                splash.setVisibility(android.view.View.GONE);
                web.setVisibility(android.view.View.VISIBLE);
            }
        });
        web.addJavascriptInterface(bridge, "ROOT");
        bridge.setWebView(web);
        web.setWebViewClient(new WebViewClient());
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setVisibility(android.view.View.INVISIBLE);
        web.loadUrl("file:///android_asset/index.html");
        // Fallback in case the JS ready signal never arrives.
        web.postDelayed(new Runnable() {
            public void run() {
                if (splash.getVisibility() == android.view.View.VISIBLE) {
                    splash.setVisibility(android.view.View.GONE);
                    web.setVisibility(android.view.View.VISIBLE);
                }
            }
        }, 5000);

        // Precompute the app list in the background so ROOT.apps() never blocks JS.
        new Thread(new Runnable() {
            public void run() { bridge.prewarmApps(); }
        }, "appcache").start();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
