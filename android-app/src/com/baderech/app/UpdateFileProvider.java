package com.baderech.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Minimal, strictly scoped read-only ContentProvider that exposes ONLY the
 * verified downloaded update APK to Android's package installer.
 */
public class UpdateFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.baderech.app.updater";
    public static final String UPDATE_FILE_NAME = "baderech-update.apk";
    public static final Uri UPDATE_URI = Uri.parse("content://" + AUTHORITY + "/" + UPDATE_FILE_NAME);

    @Override
    public boolean onCreate() {
        return true;
    }

    private File getUpdateFile(Uri uri) throws FileNotFoundException {
        if (uri == null || !UPDATE_FILE_NAME.equals(uri.getLastPathSegment())) {
            throw new FileNotFoundException("Disallowed path");
        }
        File dir = new File(getContext().getCacheDir(), "updates");
        File target = new File(dir, UPDATE_FILE_NAME);
        if (!target.exists() || !target.isFile()) {
            throw new FileNotFoundException("Update APK not found");
        }
        try {
            String dirCanon = dir.getCanonicalPath() + File.separator;
            String fileCanon = target.getCanonicalPath();
            if (!fileCanon.startsWith(dirCanon)) {
                throw new FileNotFoundException("Invalid canonical path");
            }
        } catch (Exception e) {
            throw new FileNotFoundException("Path resolution error");
        }
        return target;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) {
            throw new SecurityException("Read-only provider");
        }
        File file = getUpdateFile(uri);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File file = getUpdateFile(uri);
            String[] cols = new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor cursor = new MatrixCursor(cols, 1);
            cursor.addRow(new Object[]{UPDATE_FILE_NAME, file.length()});
            return cursor;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }
}
