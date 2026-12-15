# Text 16 px on phones and desktops, five text sizes

The root font is **16 px on every device** (it was 17 px from 768 px up), and Settings › Layout › Text size has five steps a pixel apart: Extra small 14, Small 15, Normal 16, Large 17, Extra large 18. Everything in rem follows, as before.

- **Why 16:** the browser's own size and Android's body size, one step under iOS's 17; 17 on desktops made lists roomier than they need to be, and rem steps landed on quarter pixels.
- **Why five steps of 1 px:** the old three (14 / 16 / 18 on phones, 15 / 17 / 19 on desktops) jumped 2 px at a time; one pixel is a step people can still tell apart.
- A stored Small or Large keeps its name, so it is now 15 or 17 px.
