// HMAC-SHA1 TOTP core, key baked in (RFC 4226/6238 test key "12345678901234567890").
// Only variable input is the 32-bit time-step counter. Two SHA-1 compressions
// (inner: S_in + block(counter), outer: S_out + block(H)) then truncate/mod 10^6.
// Mirrors ref.py/datapath.py/netlist.py's already RFC-vector-verified design.
//
// Two optimizations over the first working version (see README.md "Optimizing it"):
//   1. No separate `block_mem` register -- for the first 16 rounds, `sched` is a pure
//      rotation of the initial block words, so `sched[0]` already equals what
//      `block_mem[round]` used to hold. Saves 512 flip-flops (16 words x 32 bits).
//   2. `e + K[round] + w` for the NEXT round is computed and registered one cycle
//      ahead (into `ekw_reg`), so each round's critical add is just
//      `rol5(a) + f + ekw_reg` (2 levels) instead of `rol5(a) + f + e + K + w`
//      (4 sequential 32-bit adds) -- this is the classic SHA-1 round-pipelining trick.
module main(
    input clk,
    input rst,
    input start,
    input [31:0] counter,
    input [31:0] sin0,
    input [31:0] sin1,
    input [31:0] sin2,
    input [31:0] sin3,
    input [31:0] sin4,
    input [31:0] sout0,
    input [31:0] sout1,
    input [31:0] sout2,
    input [31:0] sout3,
    input [31:0] sout4,
    output [19:0] code,
    output done,
    // Six-digit seven-segment readout of the same code_r value `code` already
    // exposes, most-significant digit first (seg5 = hundred-thousands ...
    // seg0 = ones). Purely combinational off the stable code_r register, same
    // as `code` itself -- meaningful once `done` is high, holds the previous
    // value otherwise, exactly like `code` already does.
    output [6:0] seg0,
    output [6:0] seg1,
    output [6:0] seg2,
    output [6:0] seg3,
    output [6:0] seg4,
    output [6:0] seg5
);
    // KEY AS INPUT (was: 10 baked localparams for the RFC test key).
    // S_in = compress(IV, key^ipad) and S_out = compress(IV, key^opad) are the
    // HMAC precomputation -- the only way the key enters this design. Taking
    // them as inputs makes ONE build work for ANY key: the user computes these
    // 10 words offline (two SHA-1 compressions, trivial in any language) and
    // sets them on levers, instead of needing a re-synthesis per key.
    // No security change: these words are key-equivalent either way.

    localparam IDLE=0, LOAD1=1, RUN1=2, FF1=3, LOAD2=4, RUN2=5, FF2=6, TRUNC=7, DONE=8;
    reg [3:0] state;
    reg [6:0] round;

    reg [31:0] a, b, c, d, e;
    reg [31:0] sched [0:15];
    reg [31:0] ekw_reg; // e + K[round] + w for the CURRENT round, computed last cycle
    reg [31:0] h0, h1, h2, h3, h4;   // saved after first feed-forward
    reg [31:0] dg0, dg1, dg2, dg3, dg4; // final digest words (big-endian H0..H4)
    reg [19:0] code_r;
    reg done_r;

    function [31:0] rol;
        input [31:0] x;
        input [4:0] n;
        begin
            rol = (x << n) | (x >> (32 - n));
        end
    endfunction

    function [31:0] f_fn;
        input [31:0] bb, cc, dd;
        input [6:0] t;
        begin
            if (t < 20)
                f_fn = (bb & cc) | ((~bb) & dd);
            else if (t < 40)
                f_fn = bb ^ cc ^ dd;
            else if (t < 60)
                f_fn = (bb & cc) | (bb & dd) | (cc & dd);
            else
                f_fn = bb ^ cc ^ dd;
        end
    endfunction

    function [31:0] k_fn;
        input [6:0] t;
        begin
            if (t < 20) k_fn = 32'h5A827999;
            else if (t < 40) k_fn = 32'h6ED9EBA1;
            else if (t < 60) k_fn = 32'h8F1BBCDC;
            else k_fn = 32'hCA62C1D6;
        end
    endfunction

    // This round's work: only 2 sequential adds on the critical path.
    wire [31:0] w_cur = (round < 16) ? sched[0]
                       : rol(sched[13] ^ sched[8] ^ sched[2] ^ sched[0], 1);
    wire [31:0] f_cur = f_fn(b, c, d, round);
    wire [31:0] sum_cur = rol(a, 5) + f_cur + ekw_reg;

    // Next round's e + K + w, computed now (in parallel with sum_cur, off the
    // critical path) and registered for next cycle's use. next_e is just d
    // (the value e will hold next cycle); next_w looks at what `sched` will
    // be AFTER this cycle's shift -- sched[i+1] for i<=14, so it only ever
    // reads indices 1,3,9,14 of the CURRENT (pre-shift) sched.
    wire [6:0] next_round = round + 1;
    wire [31:0] next_w = (next_round < 16) ? sched[1]
                        : rol(sched[14] ^ sched[9] ^ sched[3] ^ sched[1], 1);
    wire [31:0] next_ekw = d + k_fn(next_round) + next_w;

    wire [159:0] digest_bytes = {dg0, dg1, dg2, dg3, dg4};
    wire [3:0] off = dg4[3:0];
    wire [31:0] trunc_v = digest_bytes[(159 - 8*off) -: 32];
    wire [31:0] trunc_masked = {1'b0, trunc_v[30:0]};

    integer i;
    always @(posedge clk) begin
        if (rst) begin
            state <= IDLE;
            done_r <= 0;
        end else begin
            case (state)
                IDLE: begin
                    done_r <= 0;
                    if (start) state <= LOAD1;
                end
                LOAD1: begin
                    sched[0] <= 32'h0;
                    sched[1] <= counter;
                    sched[2] <= 32'h80000000;
                    for (i = 3; i < 15; i = i + 1) sched[i] <= 32'h0;
                    sched[15] <= 32'h240;
                    a <= sin0; b <= sin1; c <= sin2; d <= sin3; e <= sin4;
                    // round 0's e+K+w: e=sin4, K[0], w0=block[0]=0 (known directly,
                    // same as sched[0] above).
                    ekw_reg <= sin4 + k_fn(0) + 32'h0;
                    round <= 0;
                    state <= RUN1;
                end
                RUN1: begin
                    e <= d; d <= c; c <= rol(b, 30); b <= a; a <= sum_cur;
                    for (i = 0; i < 15; i = i + 1) sched[i] <= sched[i+1];
                    sched[15] <= w_cur;
                    ekw_reg <= next_ekw;
                    if (round == 79) state <= FF1;
                    round <= round + 1;
                end
                FF1: begin
                    h0 <= a + sin0; h1 <= b + sin1; h2 <= c + sin2; h3 <= d + sin3; h4 <= e + sin4;
                    state <= LOAD2;
                end
                LOAD2: begin
                    sched[0] <= h0; sched[1] <= h1; sched[2] <= h2;
                    sched[3] <= h3; sched[4] <= h4; sched[5] <= 32'h80000000;
                    for (i = 6; i < 15; i = i + 1) sched[i] <= 32'h0;
                    sched[15] <= 32'h2A0;
                    a <= sout0; b <= sout1; c <= sout2; d <= sout3; e <= sout4;
                    // round 0's e+K+w for pass 2: e=sout4, K[0], w0=block[0]=h0.
                    ekw_reg <= sout4 + k_fn(0) + h0;
                    round <= 0;
                    state <= RUN2;
                end
                RUN2: begin
                    e <= d; d <= c; c <= rol(b, 30); b <= a; a <= sum_cur;
                    for (i = 0; i < 15; i = i + 1) sched[i] <= sched[i+1];
                    sched[15] <= w_cur;
                    ekw_reg <= next_ekw;
                    if (round == 79) state <= FF2;
                    round <= round + 1;
                end
                FF2: begin
                    dg0 <= a + sout0; dg1 <= b + sout1; dg2 <= c + sout2; dg3 <= d + sout3; dg4 <= e + sout4;
                    state <= TRUNC;
                end
                TRUNC: begin
                    code_r <= trunc_masked % 1000000;
                    done_r <= 1;
                    state <= DONE;
                end
                DONE: begin
                    if (!start) state <= IDLE;
                end
            endcase
        end
    end

    assign code = code_r;
    assign done = done_r;

    // Six-digit decimal breakdown of code_r (0-999999), ones place first.
    // Constant-divide/modulo, same as the existing `% 1000000` truncation
    // step above -- synthesis already handles that fine, this is no
    // different, just six more of them.
    wire [3:0] digit0 = code_r % 10;
    wire [3:0] digit1 = (code_r / 10) % 10;
    wire [3:0] digit2 = (code_r / 100) % 10;
    wire [3:0] digit3 = (code_r / 1000) % 10;
    wire [3:0] digit4 = (code_r / 10000) % 10;
    wire [3:0] digit5 = (code_r / 100000) % 10;

    // seg[6:0] = abcdefg, ACTIVE LOW -- a 0 bit lights that segment.
    //
    // MineRTL's 3x3 lamp tile (_lamp_tile in
    // minecraft_v/placement_engine/builder.py) is active-low; its own
    // docstring says "The lamps light while the signal is low." Driving it
    // with the usual active-high (common cathode) table lights exactly the
    // segments that should be dark, so the wall renders a photographic
    // negative of every digit. That was a real bug, fixed here.
    //
    // The constants below are therefore the bitwise complement of the
    // standard table. They are written out as literal complements rather
    // than as `~seven_seg(d)` on the assigns: an inverting expression there
    // makes yosys emit a layer of 42 trailing $_NOT_ cells between the
    // decode logic and the output pins, and that shape produced a
    // reproducible wrong value on seg5[5] (verified across two independent
    // place-and-route runs off the same netlist, while the equivalent RTL
    // simulated correctly on all 10 RFC vectors). Folding the inversion
    // into the constants keeps the netlist the same shape as the
    // known-good pre-inversion build -- decode straight into the pin, no
    // extra inverter layer.
    function [6:0] seven_seg_n;
        input [3:0] d;
        begin
            case (d)
                4'd0: seven_seg_n = 7'b0000001;
                4'd1: seven_seg_n = 7'b1001111;
                4'd2: seven_seg_n = 7'b0010010;
                4'd3: seven_seg_n = 7'b0000110;
                4'd4: seven_seg_n = 7'b1001100;
                4'd5: seven_seg_n = 7'b0100100;
                4'd6: seven_seg_n = 7'b0100000;
                4'd7: seven_seg_n = 7'b0001111;
                4'd8: seven_seg_n = 7'b0000000;
                4'd9: seven_seg_n = 7'b0000100;
                default: seven_seg_n = 7'b1111111;
            endcase
        end
    endfunction

    // The seg outputs are REGISTERED, not driven combinationally. This is
    // deliberate and load-bearing for the physical build, not a style
    // choice -- both combinational forms failed in place-and-route:
    //
    //   * `assign segN = ~seven_seg(digitN)` makes yosys emit a layer of 42
    //     trailing $_NOT_ cells. That routes, but produced a reproducible
    //     wrong value on seg5[5] (confirmed on BOTH the Redpiler and the
    //     interpreted redstone backends, so a real circuit fault, not a
    //     Redpiler bug), while the same RTL simulated correctly.
    //   * folding the inversion into the constants and assigning directly
    //     lets yosys merge an output bit onto an existing deep internal net
    //     (seg5[4] became net_97), leaving the pin with no local driver --
    //     routing then fails outright, deterministically.
    //
    // A flip-flop per bit forces a dedicated driver cell next to each
    // output pin, so neither the merge nor the stray-inverter case can
    // happen. Costs 42 flip-flops. The outputs simply lag code_r by one
    // clock, which is irrelevant: they are only read long after `done`.
    // ---- PHYSICAL COLUMN MAPPING (fixes the wall reading back to front) ----
    //
    // The viewer stands at lower z facing +z, and in Minecraft facing south
    // (+z) puts east (+x) on your LEFT -- so a HIGHER x renders FURTHER LEFT.
    // pin_targets.json puts seg5 at the lowest x and seg0 at the highest, so
    // the most significant digit drew on the RIGHT. The same +x-is-left
    // rendering also mirrors each glyph internally, since segment b (the
    // upper-right bar) sits at a higher x than f (upper-left).
    //
    // Both are fixed here, in logic, NOT by flipping the coordinates in
    // pin_targets.json. The coordinate set is symmetric so flipping looks
    // equivalent, but it changes which net must reach which cell and
    // place-and-route then failed outright (seg3 could not reach its new
    // column). Permuting values leaves every net on the route it already has.
    //
    //   port seg0 = LEFTMOST  column -> most significant digit (digit5)
    //   port seg5 = RIGHTMOST column -> least significant digit (digit0)
    function [6:0] mirror_seg;   // swap b<->f and c<->e; a,d,g are centred
        input [6:0] s;           // bit order is abcdefg = [6:0]
        begin
            //            a      f      e      d      c      b      g
            mirror_seg = {s[6], s[1], s[2], s[3], s[4], s[5], s[0]};
        end
    endfunction

    reg [6:0] seg0_r, seg1_r, seg2_r, seg3_r, seg4_r, seg5_r;
    always @(posedge clk) begin
        seg0_r <= mirror_seg(seven_seg_n(digit5));
        seg1_r <= mirror_seg(seven_seg_n(digit4));
        seg2_r <= mirror_seg(seven_seg_n(digit3));
        seg3_r <= mirror_seg(seven_seg_n(digit2));
        seg4_r <= mirror_seg(seven_seg_n(digit1));
        seg5_r <= mirror_seg(seven_seg_n(digit0));
    end

    // NOTE on readers: these ports are PHYSICAL, not logical. Port segN is
    // the Nth column from the LEFT and carries a MIRRORED glyph, so a reader
    // must use the mirrored pattern table and read seg0..seg5 left to right.
    // Separately, a lamp is LIT where the seg bit is 0, so a reader decoding
    // by lamp-lit state sees the ordinary active-high pattern and must NOT
    // invert again. Those readers previously carried
    // inverted tables to compensate for the polarity bug fixed here, which
    // is why every automated check reported the right code while the wall
    // itself showed the negative -- keep them in lockstep with this file.
    assign seg0 = seg0_r;
    assign seg1 = seg1_r;
    assign seg2 = seg2_r;
    assign seg3 = seg3_r;
    assign seg4 = seg4_r;
    assign seg5 = seg5_r;
endmodule
