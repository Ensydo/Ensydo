# Builds the APK and runs the unit tests: JDK, Android SDK, and Node for cap sync and the unit
# tests' script (scripts/unit-tests.sh, android-unit.yml). See README.md.
FROM ghcr.io/ensydo/mirror/docker.io/library/eclipse-temurin:21-jdk-noble@sha256:06c1f157dacf6b68198bd9a4186dd4c34ef24e65d7bbbe2a0cf8e62571ad38c9

ENV ANDROID_HOME=/opt/android-sdk
ARG CMDLINE_TOOLS=13114758
ARG NODE=24.21.0
RUN apt-get update && apt-get install -y --no-install-recommends unzip xz-utils git && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL https://nodejs.org/dist/v${NODE}/node-v${NODE}-linux-x64.tar.xz | tar -xJ -C /usr/local --strip-components 1 \
  && corepack enable \
  && mkdir -p $ANDROID_HOME/cmdline-tools \
  && curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS}_latest.zip \
  && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
  && rm /tmp/tools.zip \
  && yes | $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager --licenses > /dev/null \
  && $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager "platforms;android-36" "build-tools;35.0.0" "platform-tools" > /dev/null
