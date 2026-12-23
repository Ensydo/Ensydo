# The Android emulator check (ci.yml's `android` job, dev/android-smoke.sh): the
# Playwright image (Node, browsers) plus the Android emulator, an android-36 system image and a
# pinned Brave APK (the browser the tests play in, below). It doesn't change per commit, so the runner's Docker keeps it cached; the test image
# (dev/e2e.Dockerfile) is built on top of it with BASE=ensydo-android-emu. Runs with /dev/kvm
# passed in (the runner host has it; its job containers don't).
FROM ghcr.io/ensydo/mirror/mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579
RUN apt-get update \
    && apt-get install -y --no-install-recommends openjdk-17-jre-headless unzip libpulse0 \
    && rm -rf /var/lib/apt/lists/*
ENV ANDROID_HOME=/opt/android-sdk
ENV PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
# Same command-line tools as release.yml. The downloads (~1.5 GB, most of it the system image)
# get three tries with a pause between them, and a failure shows sdkmanager's output (its last
# lines) and the free disk (iHWdecBA: a runner too small for this job must not die here with
# nothing in the log).
RUN mkdir -p $ANDROID_HOME/cmdline-tools \
    && curl -fsSL --retry 3 --retry-delay 10 -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip \
    && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools \
    && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
    && rm /tmp/tools.zip \
    && (yes || true) | sdkmanager --licenses > /tmp/licenses.log 2>&1 \
    || { tail -30 /tmp/licenses.log 2>/dev/null; df -h /; exit 1; }
RUN for try in 1 2 3; do \
      sdkmanager "platform-tools" "emulator" "system-images;android-36;google_apis;x86_64" > /tmp/sdk.log 2>&1 \
        && tail -5 /tmp/sdk.log && rm /tmp/sdk.log && exit 0; \
      echo "sdkmanager failed (try $try of 3), its last lines:"; tr '\r' '\n' < /tmp/sdk.log | grep -v '^\s*$' | tail -40; df -h /; \
      sleep $((try * 30)); \
    done; \
    echo "sdkmanager failed 3 times, see above"; exit 1
# The phone: a Pixel 7 with 1.5 GB (the emulator's own memory grows while it plays).
RUN echo no | avdmanager create avd -n gate -k "system-images;android-36;google_apis;x86_64" -d pixel_7 >/dev/null \
    && sed -i 's/^hw.ramSize *=.*/hw.ramSize = 1536M/' /root/.android/avd/gate.avd/config.ini
RUN for api in 33 34 35; do for try in 1 2 3; do \
      sdkmanager "system-images;android-$api;google_apis;x86_64" > /tmp/sdk.log 2>&1 && break; tail -5 /tmp/sdk.log; sleep 30; \
    done; done; rm -f /tmp/sdk.log \
    && for api in 33 34 35 36; do echo no | avdmanager create avd -n api$api -k "system-images;android-$api;google_apis;x86_64" -d pixel_7 >/dev/null || exit 1; done
