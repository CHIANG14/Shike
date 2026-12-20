package com.shike.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * A tiny, app-private FileProvider for the camera output file and downloaded
 * update APK. Avoids pulling AndroidX into an intentionally small app.
 */
public class ShikeFileProvider extends ContentProvider {
    private static final String DIR_CAMERA = "camera";
    private static final String DIR_UPDATES = "updates";

    static Uri uriForCameraFile(Context context, String authority, File file) throws IOException {
        return uriForFile(context, authority, file, DIR_CAMERA);
    }

    static Uri uriForUpdateFile(Context context, String authority, File file) throws IOException {
        return uriForFile(context, authority, file, DIR_UPDATES);
    }

    private static Uri uriForFile(Context context, String authority, File file, String dirName) throws IOException {
        if (file == null) throw new IOException("missing file");
        File dir = new File(context.getCacheDir(), dirName);
        String dirPath = dir.getCanonicalPath();
        String filePath = file.getCanonicalPath();
        if (!filePath.startsWith(dirPath + File.separator)) throw new IOException("file outside its directory");
        return new Uri.Builder().scheme("content").authority(authority).appendPath(dirName).appendPath(file.getName()).build();
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        if (uri == null || uri.getPathSegments() == null || uri.getPathSegments().size() != 2
                || (!DIR_CAMERA.equals(uri.getPathSegments().get(0)) && !DIR_UPDATES.equals(uri.getPathSegments().get(0)))) throw new FileNotFoundException("bad file uri");
        String dirName = uri.getPathSegments().get(0);
        String name = uri.getPathSegments().get(1);
        if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\") || name.contains("..")) {
            throw new FileNotFoundException("bad filename");
        }
        Context ctx = getContext();
        if (ctx == null) throw new FileNotFoundException("no context");
        File dir = new File(ctx.getCacheDir(), dirName);
        File out = new File(dir, name);
        try {
            if (!out.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) throw new FileNotFoundException("bad path");
        } catch (IOException e) { throw new FileNotFoundException("bad path"); }
        return out;
    }

    @Override public boolean onCreate() { return true; }

    @Override public String getType(Uri uri) {
        if (uri != null && uri.getPathSegments() != null && !uri.getPathSegments().isEmpty()
                && DIR_UPDATES.equals(uri.getPathSegments().get(0))) return "application/vnd.android.package-archive";
        return "image/jpeg";
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolve(uri);
        int flags;
        if ("r".equals(mode)) flags = ParcelFileDescriptor.MODE_READ_ONLY;
        else if ("w".equals(mode) || "wt".equals(mode)) flags = ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
        else if ("rw".equals(mode) || "rwt".equals(mode)) flags = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
        else throw new SecurityException("unsupported mode");
        File parent = file.getParentFile();
        if (parent != null) parent.mkdirs();
        return ParcelFileDescriptor.open(file, flags);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File file = resolve(uri);
            String[] cols = projection == null ? new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE } : projection;
            MatrixCursor cursor = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = file.getName();
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = file.length();
            }
            cursor.addRow(row);
            return cursor;
        } catch (FileNotFoundException e) { return null; }
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException("read/write only"); }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { throw new UnsupportedOperationException("not supported"); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { throw new UnsupportedOperationException("not supported"); }
}
