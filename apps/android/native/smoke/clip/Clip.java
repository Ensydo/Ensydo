package com.ensydo.smokeclip;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Log;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;

/**
 * Another app for the native app's smoke run (attachments.sh builds and installs it): it draws a
 * picture, keeps it in its own files and puts its {@code content:} URI on the clipboard, as a
 * gallery's Copy does; then it closes. The app that pastes it reads it through the clipboard's grant.
 *
 *   am start -W -n com.ensydo.smokeclip/.Clip --es name pasted.png
 */
public final class Clip extends Activity {
    static final String AUTHORITY = "com.ensydo.smokeclip.files";

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        String name = getIntent().getStringExtra("name");
        if (name == null || !name.matches("[A-Za-z0-9._-]+")) name = "pasted.png";
        try {
            Bitmap picture = Bitmap.createBitmap(640, 480, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(picture);
            canvas.drawColor(Color.rgb(40, 110, 200));
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setColor(Color.rgb(250, 200, 60));
            canvas.drawCircle(320, 240, 150, paint);
            try (FileOutputStream out = new FileOutputStream(new File(getFilesDir(), name))) {
                picture.compress(Bitmap.CompressFormat.PNG, 100, out);
            }
            Uri uri = Uri.parse("content://" + AUTHORITY + "/" + name);
            getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newUri(getContentResolver(), name, uri));
            Log.i("SmokeClip", "copied " + uri);
        } catch (Exception e) {
            Log.e("SmokeClip", "couldn't copy", e);
        }
        finish();
    }

    /** The pictures, by name, read only. */
    public static final class Files extends ContentProvider {
        @Override
        public boolean onCreate() {
            return true;
        }

        private File file(Uri uri) {
            return new File(getContext().getFilesDir(), uri.getLastPathSegment());
        }

        @Override
        public String getType(Uri uri) {
            return "image/png";
        }

        @Override
        public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
        }

        @Override
        public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
            String[] columns = projection != null ? projection : new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor cursor = new MatrixCursor(columns);
            Object[] row = new Object[columns.length];
            for (int i = 0; i < columns.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = uri.getLastPathSegment();
                else if (OpenableColumns.SIZE.equals(columns[i])) row[i] = file(uri).length();
            }
            cursor.addRow(row);
            return cursor;
        }

        @Override
        public Uri insert(Uri uri, ContentValues values) {
            throw new UnsupportedOperationException();
        }

        @Override
        public int delete(Uri uri, String selection, String[] args) {
            throw new UnsupportedOperationException();
        }

        @Override
        public int update(Uri uri, ContentValues values, String selection, String[] args) {
            throw new UnsupportedOperationException();
        }
    }
}
