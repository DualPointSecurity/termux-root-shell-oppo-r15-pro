package com.rootsh.manager;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.Process;
import android.system.Os;
import android.system.StructPollfd;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class RootBridge {
    private static final String SOCKET = "/data/local/tmp/.rootsh/rootd.sock";
    private final Context ctx;
    private final Runnable onReady;
    private final ExecutorService pool = Executors.newFixedThreadPool(2, new java.util.concurrent.ThreadFactory() {
        public Thread newThread(Runnable r) { return new Thread(r, "rootio"); }
    });
    private volatile WebView web;
    private volatile String appsCache = "[]";

    public RootBridge(Context ctx, Runnable onReady) { this.ctx = ctx; this.onReady = onReady; }

    public void setWebView(WebView w) { this.web = w; }

    @JavascriptInterface
    public void ready() {
        android.util.Log.i("RootMgr", "ready() called");
        if (onReady != null) ((Activity) ctx).runOnUiThread(onReady);
    }

    public void prewarmApps() {
        try { appsCache = buildApps(); } catch (Exception ignored) {}
    }

    private void debug(String s) {
        try {
            File f = new File(ctx.getExternalFilesDir(null), "debug.log");
            FileOutputStream os = new FileOutputStream(f, true);
            os.write((System.currentTimeMillis() + " " + s + "\n").getBytes("UTF-8"));
            os.close();
        } catch (Exception ignored) {}
    }

    // Single short attempt; rootd answers in milliseconds, so 900ms is plenty.
    // Never blocks the JS thread (callers use async()).
    private String reqRaw(String line) {
        LocalSocket s = new LocalSocket();
        try {
            s.connect(new LocalSocketAddress(SOCKET, LocalSocketAddress.Namespace.FILESYSTEM));
            FileDescriptor fd = s.getFileDescriptor();
            byte[] cmd = (line + "\n").getBytes("UTF-8");
            int off = 0;
            while (off < cmd.length) off += Os.write(fd, cmd, off, cmd.length - off);
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            long deadline = System.currentTimeMillis() + 900;
            while (true) {
                StructPollfd p = new StructPollfd();
                p.fd = fd;
                p.events = (short) 1; // POLLIN
                int left = (int) Math.max(0, deadline - System.currentTimeMillis());
                if (left == 0) break;
                int pr = Os.poll(new StructPollfd[]{p}, left);
                if (pr <= 0) break;
                int n = Os.read(fd, b, 0, b.length);
                if (n <= 0) break;
                buf.write(b, 0, n);
                if (buf.size() > 262144) break;
            }
            return buf.size() > 0 ? buf.toString("UTF-8") : "-1\nno response";
        } catch (Exception e) {
            return "-1\n" + e;
        } finally {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    // Legacy synchronous API (used internally by boot()).
    @JavascriptInterface
    public String req(String line) { return reqRaw(line); }

    // Non-blocking API: result delivered via window.__rootCb(id, result).
    @JavascriptInterface
    public void async(final String line, final int id) {
        pool.execute(new Runnable() {
            public void run() {
                final String res = reqRaw(line);
                final WebView w = web;
                if (w != null) {
                    ((Activity) ctx).runOnUiThread(new Runnable() {
                        public void run() {
                            try {
                                w.evaluateJavascript("window.__rootCb(" + id + "," +
                                        org.json.JSONObject.quote(res) + ")", null);
                            } catch (Exception ignored) {}
                        }
                    });
                }
            }
        });
    }

    @JavascriptInterface
    public String apps() {
        if ("[]".equals(appsCache)) prewarmApps();
        return appsCache;
    }

    private String buildApps() {
        PackageManager pm = ctx.getPackageManager();
        List<ApplicationInfo> list = pm.getInstalledApplications(0);
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            ApplicationInfo ai = list.get(i);
            CharSequence cs = ai.loadLabel(pm);
            String label = (cs == null) ? ai.packageName : cs.toString();
            if (i > 0) sb.append(',');
            sb.append("{\"label\":\"").append(esc(label))
              .append("\",\"pkg\":\"").append(esc(ai.packageName))
              .append("\",\"uid\":").append(ai.uid)
              .append(",\"sys\":").append((ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0 ? 1 : 0)
              .append('}');
        }
        return sb.append(']').toString();
    }

    @JavascriptInterface
    public String boot() {
        final File dir = new File(ctx.getFilesDir(), "rootpack");
        try {
            if (!dir.exists() && !dir.mkdirs()) return "err: cannot create " + dir;
            String[] files = {"kgroot", "rootd", "boot.sh", "sockping", "closefds"};
            for (String f : files) {
                File dst = new File(dir, f);
                InputStream is = ctx.getAssets().open("rootpack/" + f);
                FileOutputStream os = new FileOutputStream(dst);
                byte[] b = new byte[8192];
                int n;
                while ((n = is.read(b)) > 0) os.write(b, 0, n);
                is.close();
                os.close();
                dst.setReadable(true, false);
                dst.setExecutable(true, false);
            }
        } catch (Exception e) {
            return "err: " + e;
        }

        new Thread(new Runnable() {
            public void run() {
                for (int i = 1; i <= 14; i++) {
                    debug("BOOT attempt " + i);
                    try {
                        String cmd = dir.getAbsolutePath() + "/boot.sh " + Process.myUid() + " " + ctx.getPackageName();
                        ProcessBuilder pb = new ProcessBuilder(dir.getAbsolutePath() + "/kgroot",
                                "--attempts", "4", "--timeout", "1000", "--child-wait-ms", "1000");
                        pb.environment().put("KG_CMD", cmd);
                        pb.redirectErrorStream(true);
                        pb.redirectOutput(new File(ctx.getFilesDir(), "kgroot-attempt.log"));
                        java.lang.Process p = pb.start();
                        try {
                            if (!p.waitFor(30, TimeUnit.SECONDS)) p.destroy();
                        } catch (InterruptedException ie) {
                            p.destroy();
                        }
                        p.destroy();
                    } catch (Exception e) {
                        debug("BOOT launch err: " + e);
                    }
                    for (int w = 0; w < 12; w++) {
                        if (reqRaw("STATUS").startsWith("0 ")) {
                            debug("BOOT success at attempt " + i);
                            return;
                        }
                        try { Thread.sleep(500); } catch (InterruptedException ignored) {}
                    }
                    try { Thread.sleep(600); } catch (InterruptedException ignored) {}
                }
                debug("BOOT exhausted");
            }
        }, "rootboot").start();
        return "ok launched";
    }

    private static String esc(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') sb.append('\\').append(c);
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c < 32) sb.append(' ');
            else sb.append(c);
        }
        return sb.toString();
    }
}
