package com.ensydo.nativeapp.reading;

import android.graphics.Bitmap;
import com.ensydo.nativeapp.reading.IPictureWords;

/** The app to its picture reader's process (ReaderService). */
oneway interface IPictureReader {
    void read(in Bitmap picture, IPictureWords answer);
}
