# Allo static weights for share images

The site loads Allo's variable font straight from the `allo-font` package
(see `app/layout.tsx`). The share-image renderer (`app/og`) can't read
variable or woff2 fonts, so these two static WOFF files were cut from that
same `AlloVariable.woff2` with fontTools:

```sh
python -m fontTools.varLib.instancer AlloVariable.woff2 wght=500 ROND=50 opsz=32 --static -o allo-500.ttf
python -c "from fontTools.ttLib import TTFont; f=TTFont('allo-500.ttf'); f.flavor='woff'; f.save('allo-latin-500-normal.woff')"
```

(and the same with `wght=700`). Allo is licensed under the SIL Open Font
License 1.1; see `OFL.txt`.
