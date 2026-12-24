package com.ensydo.nativeapp.reading;

/** The reader's answer; null when it couldn't read the picture. */
oneway interface IPictureWords {
    void words(@nullable String words);
}
