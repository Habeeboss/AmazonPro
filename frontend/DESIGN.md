# AmazonPro React design notes

- The system font stack keeps the interface readable and avoids font downloads. Light and dark palettes follow the browser preference. Amber is used for fills, and primary buttons have dark labels. Accessible focus styling uses a two-pixel blue outline with offset.
- The hero combines a radial amber highlight with a warm background. The sticky header uses a translucent surface, and product photography sits in a reserved 4:5 frame.
- Layouts start at two columns, then use three at 640 px, four at 1024 px, and five at 1280 px. At 768 px the search box and account navigation move into the header. At 1024 px product and cart details use two columns with a sticky summary.
- Controls have a minimum 44 px height. Product images use product names as alternate text. A native dialog manages account drawer focus, and live regions announce search counts, cart changes, and checkout status.
- Hover and card motion use 150–200 ms transitions. Reduced-motion preferences collapse transitions and disable transforms.
