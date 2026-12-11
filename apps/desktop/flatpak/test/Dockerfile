# The GNOME or KDE session of dev/portal-check, with Flatpak. test.sh builds it on ensydo-portal-<de>.
ARG DE
FROM ensydo-portal-${DE}
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  flatpak fuse3 python3-gi gir1.2-glib-2.0 && rm -rf /var/lib/apt/lists/*
