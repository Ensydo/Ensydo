#!/bin/bash
# Presses the app's portal shortcut the way KDE does: kglobalacceld invokes it.
comps=$(qdbus6 --literal org.kde.kglobalaccel /kglobalaccel org.kde.KGlobalAccel.allComponents | grep -o '/component/[A-Za-z0-9_]*')
echo "components: $(echo $comps)"
c=$(echo "$comps" | grep -i -E "com.ensydo.app|ensydo|electron|token" | head -1)
[ -z "$c" ] && { echo "no component for the app"; exit 1; }
echo "keys: $(qdbus6 --literal org.kde.kglobalaccel "$c" org.kde.kglobalaccel.Component.allShortcutInfos | head -c 600)"
qdbus6 org.kde.kglobalaccel "$c" org.kde.kglobalaccel.Component.shortcutNames | while read -r n; do
  echo "invoke $c $n"; qdbus6 org.kde.kglobalaccel "$c" org.kde.kglobalaccel.Component.invokeShortcut "$n"
done
