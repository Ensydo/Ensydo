# Throwaway: tasks whose text is hard to write down (sourced by inspect.sh's `special`).
"${cli[@]}" list add 'Büro / "Ablage" 🗂' &&
"${cli[@]}" add $'Quotes " and \' and \\ backslash,\ttab' --body $'Line one\r\n\r\n- *Zoë* 👩‍👩‍👧 שלום 你好\n- <script>alert(1)</script> &amp; \\u0000 }]\n\u2028end' --tag "über#1" &&
"${cli[@]}" add 'Akten  ordnen {"a": [1]}' --list 'Büro / "Ablage" 🗂' --section 'Ä "§"' &&
"${cli[@]}" comment "$("${cli[@]}" ls 'Büro / "Ablage" 🗂' --json | python3 "$INSPECT/task-id.py" 'Akten  ordnen {"a": [1]}')" $'Zeile 1\nZeile 2 "zitiert"'
