// Testbench for the KEY-AS-INPUT variant of the TOTP core.
//
// The point of this variant is that one build serves any key, so this bench
// deliberately runs TWO DIFFERENT KEYS through the same instance. A bench that
// only ever drove the RFC test key could not distinguish a real key input from
// a leftover baked constant.
//
// It also covers a realistic wall-clock time step (59885304, 14 bits high);
// every earlier bench used only counters 0-9, which drive just the low 4 bits.
`timescale 1ns/1ps
module tb_main;
    reg clk = 0;
    reg rst, start;
    reg [31:0] counter;
    reg [31:0] sin0, sin1, sin2, sin3, sin4;
    reg [31:0] sout0, sout1, sout2, sout3, sout4;
    wire [19:0] code;
    wire done;
    wire [6:0] seg0, seg1, seg2, seg3, seg4, seg5;

    main dut(.clk(clk), .rst(rst), .start(start), .counter(counter),
             .sin0(sin0), .sin1(sin1), .sin2(sin2), .sin3(sin3), .sin4(sin4),
             .sout0(sout0), .sout1(sout1), .sout2(sout2), .sout3(sout3), .sout4(sout4),
             .code(code), .done(done),
             .seg0(seg0), .seg1(seg1), .seg2(seg2), .seg3(seg3), .seg4(seg4), .seg5(seg5));

    always #5 clk = ~clk;

    integer fails;

    task run_one(input [31:0] ctr, input integer expect_code);
        begin
            rst = 1; @(posedge clk); @(posedge clk); rst = 0;
            counter = ctr;
            start = 1;
            @(posedge clk);
            @(posedge clk);
            start = 0;
            wait (done == 1);
            @(posedge clk);
            if (code !== expect_code[19:0]) begin
                $display("FAIL counter=%0d expected=%0d got=%0d", ctr, expect_code, code);
                fails = fails + 1;
            end else begin
                $display("PASS counter=%0d code=%0d", ctr, code);
            end
            @(posedge clk);
        end
    endtask

    initial begin
        fails = 0;
        rst = 1; start = 0; counter = 0;
        sin0=0; sin1=0; sin2=0; sin3=0; sin4=0;
        sout0=0; sout1=0; sout2=0; sout3=0; sout4=0;
        @(posedge clk); @(posedge clk);
        rst = 0;

        // RFC 4226 test key counter=0 -> 755224
        sin0=32'hcbc80c8c; sin1=32'hf599e2ac; sin2=32'hbdb8c832; sin3=32'hda95c1c3; sin4=32'hf8683025;
        sout0=32'h98bdbdcd; sout1=32'h58e07bfe; sout2=32'had5cddea; sout3=32'h3ac0430b; sout4=32'hfe106825;
        run_one(32'd0, 755224);

        // RFC 4226 test key counter=1 -> 287082
        sin0=32'hcbc80c8c; sin1=32'hf599e2ac; sin2=32'hbdb8c832; sin3=32'hda95c1c3; sin4=32'hf8683025;
        sout0=32'h98bdbdcd; sout1=32'h58e07bfe; sout2=32'had5cddea; sout3=32'h3ac0430b; sout4=32'hfe106825;
        run_one(32'd1, 287082);

        // RFC 4226 test key counter=59885304 -> 071952
        sin0=32'hcbc80c8c; sin1=32'hf599e2ac; sin2=32'hbdb8c832; sin3=32'hda95c1c3; sin4=32'hf8683025;
        sout0=32'h98bdbdcd; sout1=32'h58e07bfe; sout2=32'had5cddea; sout3=32'h3ac0430b; sout4=32'hfe106825;
        run_one(32'd59885304, 71952);

        // a different key counter=0 -> 282760
        sin0=32'hdd7977cc; sin1=32'h524ae662; sin2=32'he7271f7e; sin3=32'h08988da5; sin4=32'ha6752811;
        sout0=32'h9d05c23c; sout1=32'h9147519f; sout2=32'hb4f768d0; sout3=32'h47167008; sout4=32'h90b6da0d;
        run_one(32'd0, 282760);

        // a different key counter=1 -> 996554
        sin0=32'hdd7977cc; sin1=32'h524ae662; sin2=32'he7271f7e; sin3=32'h08988da5; sin4=32'ha6752811;
        sout0=32'h9d05c23c; sout1=32'h9147519f; sout2=32'hb4f768d0; sout3=32'h47167008; sout4=32'h90b6da0d;
        run_one(32'd1, 996554);

        // a different key counter=59885304 -> 275690
        sin0=32'hdd7977cc; sin1=32'h524ae662; sin2=32'he7271f7e; sin3=32'h08988da5; sin4=32'ha6752811;
        sout0=32'h9d05c23c; sout1=32'h9147519f; sout2=32'hb4f768d0; sout3=32'h47167008; sout4=32'h90b6da0d;
        run_one(32'd59885304, 275690);

        if (fails == 0) $display("ALL PASS (2 keys x 3 counters)");
        else $display("%0d FAILURES", fails);
        $finish;
    end
endmodule
