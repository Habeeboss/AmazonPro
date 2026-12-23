type CategoryArt = { image: string; shade: string; highlight: string };

// Use representative photos from the imported catalog. Category names are the catalog slugs.
const art = new Map<string, CategoryArt>(Object.entries({
    "beauty": { image: "https://cdn.dummyjson.com/product-images/beauty/eyeshadow-palette-with-mirror/thumbnail.webp", shade: "#4b1735", highlight: "#9a426b" },
    "fragrances": { image: "https://cdn.dummyjson.com/product-images/fragrances/dior-j'adore/thumbnail.webp", shade: "#3b231b", highlight: "#996735" },
    "furniture": { image: "https://cdn.dummyjson.com/product-images/furniture/annibale-colombo-sofa/thumbnail.webp", shade: "#2f3024", highlight: "#797755" },
    "groceries": { image: "https://cdn.dummyjson.com/product-images/groceries/apple/thumbnail.webp", shade: "#24432a", highlight: "#668548" },
    "home-decoration": { image: "https://cdn.dummyjson.com/product-images/home-decoration/house-showpiece-plant/thumbnail.webp", shade: "#52382d", highlight: "#ac735c" },
    "kitchen-accessories": { image: "https://cdn.dummyjson.com/product-images/kitchen-accessories/boxed-blender/thumbnail.webp", shade: "#1c4242", highlight: "#508e83" },
    "laptops": { image: "https://cdn.dummyjson.com/product-images/laptops/apple-macbook-pro-14-inch-space-grey/thumbnail.webp", shade: "#182946", highlight: "#546c9b" },
    "mens-shirts": { image: "https://cdn.dummyjson.com/product-images/mens-shirts/blue-&-black-check-shirt/thumbnail.webp", shade: "#263246", highlight: "#576986" },
    "mens-shoes": { image: "https://cdn.dummyjson.com/product-images/mens-shoes/nike-air-jordan-1-red-and-black/thumbnail.webp", shade: "#421f24", highlight: "#af5557" },
    "mens-watches": { image: "https://cdn.dummyjson.com/product-images/mens-watches/longines-master-collection/thumbnail.webp", shade: "#292629", highlight: "#837052" },
    "mobile-accessories": { image: "https://cdn.dummyjson.com/product-images/mobile-accessories/apple-airpods-max-silver/thumbnail.webp", shade: "#26324e", highlight: "#727ab0" },
    "motorcycle": { image: "https://cdn.dummyjson.com/product-images/motorcycle/kawasaki-z800/thumbnail.webp", shade: "#243923", highlight: "#66854e" },
    "skin-care": { image: "https://cdn.dummyjson.com/product-images/skin-care/olay-ultra-moisture-shea-butter-body-wash/thumbnail.webp", shade: "#453853", highlight: "#937da7" },
    "smartphones": { image: "https://cdn.dummyjson.com/product-images/smartphones/iphone-13-pro/thumbnail.webp", shade: "#263145", highlight: "#577b91" },
    "sports-accessories": { image: "https://cdn.dummyjson.com/product-images/sports-accessories/basketball/thumbnail.webp", shade: "#55291f", highlight: "#ad6942" },
    "sunglasses": { image: "https://cdn.dummyjson.com/product-images/sunglasses/classic-sun-glasses/thumbnail.webp", shade: "#503323", highlight: "#a98151" },
    "tablets": { image: "https://cdn.dummyjson.com/product-images/tablets/samsung-galaxy-tab-s8-plus-grey/thumbnail.webp", shade: "#223944", highlight: "#638597" },
    "tops": { image: "https://cdn.dummyjson.com/product-images/tops/blue-frock/thumbnail.webp", shade: "#3c345d", highlight: "#8781b9" },
    "vehicle": { image: "https://cdn.dummyjson.com/product-images/vehicle/charger-sxt-rwd/thumbnail.webp", shade: "#352630", highlight: "#836278" },
    "womens-bags": { image: "https://cdn.dummyjson.com/product-images/womens-bags/blue-women's-handbag/thumbnail.webp", shade: "#344752", highlight: "#658d9b" },
    "womens-dresses": { image: "https://cdn.dummyjson.com/product-images/womens-dresses/black-women's-gown/thumbnail.webp", shade: "#433248", highlight: "#8c698f" },
    "womens-jewellery": { image: "https://cdn.dummyjson.com/product-images/womens-jewellery/green-crystal-earring/thumbnail.webp", shade: "#203e36", highlight: "#578978" },
    "womens-shoes": { image: "https://cdn.dummyjson.com/product-images/womens-shoes/golden-shoes-woman/thumbnail.webp", shade: "#51372a", highlight: "#ad825a" },
    "womens-watches": { image: "https://cdn.dummyjson.com/product-images/womens-watches/watch-gold-for-women/thumbnail.webp", shade: "#50373a", highlight: "#ae7c79" }
}));

export function categoryArt(name: string) {
    return art.get(name.trim().toLowerCase().replace(/\s+/g, "-"));
}
