// The poster's hand, pinching a string between finger and thumb. Drawn over a posed view of the WebXR generic hand
// (WebXR Input Profiles by Amazon and Meta, MIT licence).
//
// Units: 100 = wrist to middle knuckle. The pinch is at 0,0 and y points down. This is the hand on the right: the
// forearm leaves towards +x and is long enough to run off the stage. Mirror x for the hand on the left.
// The gap inside the pinch is wound the other way round, so it stays open with either fill rule.
// The creases are open lines in the colour behind the hand: about 1.8 wide, with round ends.
export const HAND = {
  outline: [
    'M-5.7 1C-6.6 0.2 -7.1 -1.1 -7 -2.7C-6.6 -9.4 -4.5 -17.2 -1.4 -22.9C2.2 -29.6 11.9 -42.1 20 -43.2C30.9 -44.7 41.3 -37.4 52.2 -39.7', // index finger
    'C53.7 -42.9 54.1 -46.8 53.6 -50.3C52.7 -56.6 44.3 -75 39.2 -81.3C33.1 -88.9 22.5 -95.6 14.2 -101.7C9.7 -105.1 -8.2 -116.5 -2.8 -123.6C1.1 -128.6 7.1 -122.3 10.5 -120.1C24.1 -111.5 49.4 -97.7 54.1 -93C60.2 -86.9 62.9 -78.1 68.6 -71.8', // middle finger
    'C68.2 -76.2 68 -81.8 66.3 -85.8C63.5 -92.1 49.6 -108.6 47.2 -111.1C43.5 -115 39.2 -118.2 35.4 -121.9C32.5 -124.7 26.8 -132.9 32.6 -136C38.9 -139.3 55.2 -123 66.5 -111.1C77.2 -99.9 80.1 -96.6 85 -81.5C86.7 -76.1 88.8 -70.7 90.5 -65.2', // ring finger
    'C91.4 -69.2 93.1 -74.3 92.6 -78.3C92.2 -82.9 83.5 -100.2 79.2 -106.3C75 -112.2 68.4 -119.4 72.8 -124.6C78.7 -131.5 106.8 -96.2 106.8 -72.7C106.8 -62.5 101 -51.7 103.9 -44.8', // little finger
    'C106.1 -39.6 120.1 -27.6 125.7 -22.1C138.4 -9.6 147.1 3.3 158.9 13.9C168.5 22.5 179.8 28.4 195.1 29.3', // back of the hand
    'C246.2 32.5 434.1 44.7 1026.6 71.3L1026.6 155.1C720.1 148.9 495.4 130.6 393.3 112.2C317.7 98.5 260.5 82.2 217.6 76.2C193 72.8 174.7 72.6 154.2 67.6', // forearm
    'C132.4 62.3 124.2 47.2 108.9 46.4C99.1 45.9 90.9 48.5 79.1 45.3', // ball of the thumb
    'C62.3 40.6 51.1 30.5 36.3 24.5C26.1 20.4 18 19.2 8.8 16.3C2 14.2 -8.2 12.7 -7.9 6.7C-7.8 4.5 -6.9 2.5 -5.7 1Z', // thumb
    'M5.6 -1C10.7 -1.4 14.3 -0.5 18.4 0.4C27.6 2.5 36.8 5.3 46.5 6.1C52.6 6.6 58.9 7.2 61 2C63.3 -3.5 60.9 -11.6 54.7 -14.5C47.5 -17.9 34.3 -20 25.5 -24.3C23.1 -25.5 22.1 -25.7 20.4 -23.9C15.5 -18.6 8.6 -12.7 5.6 -1Z', // the gap inside the pinch
  ].join(''),
  creases: [
    'M-5.7 1C-2.2 -0.3 1.6 -0.9 5.6 -1', // thumb against index finger
    'M52.2 -39.7C57.2 -41.1 62.3 -43.3 68.4 -43.5', // root of the index finger
    'M68.6 -71.8C73 -65.7 77.7 -60 83 -55', // middle finger in front of the ring finger
    'M90.5 -65.2C91.2 -61.7 91.8 -58.5 93.7 -55.4', // ring finger in front of the little finger
    'M-3.1 4.3C1.4 3.7 6.5 7.6 6 14.5', // nails, from the thumb
    'M0.4 -123.8C0 -120.5 4.5 -116 13.5 -117.1', // middle
    'M34.1 -135C33.9 -131.4 38.4 -126 46.2 -127.5', // ring
    'M76 -124.2C76.3 -121.1 80.1 -116.2 85.2 -115.6', // little
  ],
};
