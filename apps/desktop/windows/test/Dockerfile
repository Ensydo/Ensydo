# The installer in Wine 11 with a virtual display (test.sh). The same image as build.sh and
# release.yml's `windows` job.
FROM ghcr.io/ensydo/mirror/docker.io/electronuserland/builder:wine@sha256:f3a8d451994c881d0972e7b1846ee4d4fdc15eb41fc6b1f350b38cbf99ca90fe
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -qq -y --no-install-recommends \
    xvfb xauth imagemagick xdotool > /dev/null && rm -rf /var/lib/apt/lists/*
