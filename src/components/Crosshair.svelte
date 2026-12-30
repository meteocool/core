<!-- The middle of a point on a map: two hairlines with a gap where they would
     cross, cased so they read on any echo. Centred on its parent's corner. -->
<span class="cross" aria-hidden="true"></span>

<style>
  .cross {
    position: absolute;
    top: -14px;
    left: -14px;
    width: 28px;
    height: 28px;
    background:
      linear-gradient(#1d2129 0 0) 50% 0 / 2px 10px,
      linear-gradient(#1d2129 0 0) 50% 100% / 2px 10px,
      linear-gradient(#1d2129 0 0) 0 50% / 10px 2px,
      linear-gradient(#1d2129 0 0) 100% 50% / 10px 2px;
    background-repeat: no-repeat;
    filter: drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #fff);
  }
</style>
