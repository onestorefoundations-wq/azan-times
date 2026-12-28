package com.pro26.masjid_display;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Downloads a newer release of this app and hands it to Android's installer.
 *
 * Nothing is installed silently: Android always shows its own confirmation. The
 * job here is that whoever is standing at the TV has one button to press rather
 * than a browser download and a file manager to find it in.
 *
 * Only this app's own releases are accepted: the link must point at our GitHub
 * releases, and the file must be the same package, newer, and signed with the
 * key this install was signed with.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String RELEASE_PREFIX =
            "https://github.com/onestorefoundations-wq/azan-times/releases/download/";

    /** Far above any real build; stops a bad response filling a small TV box. */
    private static final long MAX_BYTES = 100L * 1024 * 1024;

    private static final int TIMEOUT_MS = 30_000;

    /** One thread, so a download and an install check never touch the file together. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    /** Set while the user is away granting the install permission. */
    private boolean installOnResume = false;

    @Override
    public void load() {
        // After an update the file that installed it is no longer newer.
        worker.execute(() -> {
            if (apkFile().exists() && verifiedUpdate(apkFile()) == null) apkFile().delete();
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }

    /** Resolves once {@code version} is on disk and verified. Safe to call again. */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String version = call.getString("version", "");
        if (url == null || !url.startsWith(RELEASE_PREFIX) || url.contains("..")) {
            call.reject("Not a release of this app");
            return;
        }

        worker.execute(() -> {
            File target = apkFile();
            PackageInfo existing = target.exists() ? verifiedUpdate(target) : null;
            if (existing != null && version != null && version.equals(existing.versionName)) {
                call.resolve();
                return;
            }

            File partial = new File(target.getParentFile(), "update.part");
            try {
                fetch(url, partial);
                if (verifiedUpdate(partial) == null) {
                    call.reject("The downloaded file is not a valid update for this app");
                    return;
                }
                target.delete();
                if (!partial.renameTo(target)) {
                    call.reject("Could not save the update");
                    return;
                }
                call.resolve();
            } catch (IOException e) {
                call.reject("Download failed", e);
            } finally {
                partial.delete();
            }
        });
    }

    /**
     * Opens Android's installer. When this app may not install packages yet,
     * opens that setting instead and carries on once the user comes back.
     */
    @PluginMethod
    public void install(PluginCall call) {
        if (!mayInstall()) {
            installOnResume = true;
            if (!openInstallPermission()) {
                installOnResume = false;
                call.reject("Allow installing unknown apps for Masjid Display in the TV settings");
                return;
            }
            JSObject result = new JSObject();
            result.put("needsPermission", true);
            call.resolve(result);
            return;
        }

        worker.execute(() -> {
            if (openInstaller()) {
                JSObject result = new JSObject();
                result.put("needsPermission", false);
                call.resolve(result);
            } else {
                call.reject("Could not open the installer");
            }
        });
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (!installOnResume) return;
        installOnResume = false;
        if (mayInstall()) worker.execute(this::openInstaller);
    }

    private boolean mayInstall() {
        // Before Android 8 this is one device-wide switch, and the installer
        // itself tells the user when it is off.
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private boolean openInstallPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        Intent own = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
        // Cheap TV firmware often lacks the per-app screen.
        return start(own) || start(new Intent(Settings.ACTION_SECURITY_SETTINGS));
    }

    private boolean openInstaller() {
        File apk = apkFile();
        if (!apk.exists() || verifiedUpdate(apk) == null) return false;
        Uri uri = FileProvider.getUriForFile(
                getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return start(intent);
    }

    private boolean start(Intent intent) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    private File apkFile() {
        File dir = new File(getContext().getCacheDir(), "updates");
        dir.mkdirs();
        return new File(dir, "update.apk");
    }

    private static void fetch(String url, File out) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + status);
            long total = 0;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = connection.getInputStream();
                 OutputStream file = new FileOutputStream(out)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_BYTES) throw new IOException("File too large");
                    file.write(buffer, 0, read);
                }
            }
        } finally {
            connection.disconnect();
        }
    }

    /** The APK's details if it is a newer build of this app with our key, else null. */
    @SuppressWarnings("deprecation")
    private PackageInfo verifiedUpdate(File apk) {
        Context context = getContext();
        PackageManager pm = context.getPackageManager();
        // GET_SIGNATURES rather than GET_SIGNING_CERTIFICATES: Android 9 and 10
        // leave signingInfo empty when reading an APK file.
        PackageInfo candidate =
                pm.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNATURES);
        if (candidate == null || !context.getPackageName().equals(candidate.packageName)) return null;
        try {
            PackageInfo installed =
                    pm.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNATURES);
            if (PackageInfoCompat.getLongVersionCode(candidate)
                    <= PackageInfoCompat.getLongVersionCode(installed)) return null;
            return sameSigners(candidate.signatures, installed.signatures) ? candidate : null;
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    private static boolean sameSigners(Signature[] a, Signature[] b) {
        if (a == null || b == null || a.length == 0) return false;
        Set<Signature> left = new HashSet<>(Arrays.asList(a));
        return left.equals(new HashSet<>(Arrays.asList(b)));
    }
}
