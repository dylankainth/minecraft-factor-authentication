import sys, io, struct
sys.path.insert(0, '.')
import ref

def s_words(key):
    k = key.ljust(64, b'\x00')
    ipad = struct.unpack('>16I', bytes(b ^ 0x36 for b in k))
    opad = struct.unpack('>16I', bytes(b ^ 0x5C for b in k))
    return tuple(ref.compress(ref.IV, ipad)), tuple(ref.compress(ref.IV, opad))

KEYS = [
    (b"12345678901234567890", "RFC 4226 test key"),
    (b"Hello!\xde\xad\xbe\xef", "a different key"),
]
cases = []
for key, label in KEYS:
    sin, sout = s_words(key)
    for ctr in (0, 1, 59885304):
        cases.append((label, sin, sout, int(ctr), int(ref.hotp(key, ctr))))

lines = []
for label, sin, sout, ctr, code in cases:
    lines.append("        // {} counter={} -> {:06d}".format(label, ctr, code))
    lines.append("        sin0=32'h{:08x}; sin1=32'h{:08x}; sin2=32'h{:08x}; sin3=32'h{:08x}; sin4=32'h{:08x};".format(*sin))
    lines.append("        sout0=32'h{:08x}; sout1=32'h{:08x}; sout2=32'h{:08x}; sout3=32'h{:08x}; sout4=32'h{:08x};".format(*sout))
    lines.append("        run_one(32'd{}, {});".format(ctr, code))
    lines.append("")

body = "\n".join(lines)
tb = r'''// Testbench for the KEY-AS-INPUT variant of the TOTP core.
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

__BODY__
        if (fails == 0) $display("ALL PASS (2 keys x 3 counters)");
        else $display("%0d FAILURES", fails);
        $finish;
    end
endmodule
'''.replace("__BODY__", body)

io.open('MineRTL_designs/totp_core_keyin_tb/tb_main.v', 'w', encoding='utf-8', newline='\n').write(tb)
print("wrote tb, %d cases:" % len(cases))
for label, sin, sout, ctr, code in cases:
    print("   %-20s ctr=%-10d -> %06d" % (label, ctr, code))
