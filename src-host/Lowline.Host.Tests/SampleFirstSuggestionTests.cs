using System.Text.Json;

namespace Lowline.Host.Tests;

/// <summary>
/// How many saved requests the sample template a new vault starts with (<c>sampleTemplate</c> in the UI) needs before
/// its judgment field is first offered a value, as the sidecar decides it: each count is a vault of that many confirmed
/// documents whose thresholds are chosen on all of them, then asked about one more. Runs only with
/// <c>LOWLINE_PERF=1</c>; writes its figures to <c>LOWLINE_PERF_OUT</c> when set.
/// </summary>
public sealed class SampleFirstSuggestionTests
{
    /// <summary>The sample's fields, as its Formdown declares them.</summary>
    private static readonly TemplateSnapshot Sample = Templates.Of("sample@1",
    [
        new TemplateField("요청", "text", Typed: true),
        new TemplateField("부서", "select", Options: ["영업", "개발", "인사", "총무"]),
        new TemplateField("담당", "radio", Options: ["장비", "계정", "급여", "시설"]),
        new TemplateField("메모", "textarea", Typed: true),
    ], Suggest: ["담당"]);

    private static readonly string[] Departments = ["영업", "개발", "인사", "총무"];
    private static readonly string[] Owners = ["장비", "계정", "급여", "시설"];

    /// <summary>What a request about each kind of work says, so the words of a request can tell its owner.</summary>
    private static readonly string[][] Wording =
    [
        ["노트북 교체", "모니터 고장", "프린터 토너"],
        ["비밀번호 초기화", "메일 계정 생성", "권한 요청"],
        ["급여 명세 확인", "연말정산 서류", "수당 문의"],
        ["회의실 냉방", "사무실 조명", "출입증 재발급"],
    ];

    /// <summary>
    /// The ways a sample vault's requests can go. <c>department</c>: 부서 alone says who handles it. <c>words</c>: any
    /// department asks for any kind, and only the request's words say which. <c>mostly</c>: 부서 says it nine times in ten.
    /// </summary>
    private static DocumentSnapshot Request(string shape, int i, Random random)
    {
        var department = random.Next(4);
        var owner = shape switch
        {
            "department" => department,
            "mostly" => random.NextDouble() < 0.9 ? department : random.Next(4),
            _ => random.Next(4),
        };
        var words = Wording[owner][random.Next(3)];
        var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(
            new Dictionary<string, string> { ["요청"] = $"{words} {i}", ["부서"] = Departments[department], ["담당"] = Owners[owner] }))!;
        return new DocumentSnapshot($"문서/{i:D4}.md", "sample@1", values, i);
    }

    [Theory]
    [InlineData("department")]
    [InlineData("mostly")]
    [InlineData("words")]
    public async Task Measures_the_saved_requests_before_the_first_suggestion(string shape)
    {
        Assert.SkipUnless(Environment.GetEnvironmentVariable("LOWLINE_PERF") == "1", "set LOWLINE_PERF=1 to measure");
        var ct = TestContext.Current.CancellationToken;
        const int Most = 120;
        var offered = new List<int>();
        foreach (var seed in Enumerable.Range(1, 5))
        {
            var random = new Random(seed);
            var documents = Enumerable.Range(0, Most + 1).Select(i => Request(shape, i, random)).ToArray();
            int? first = null;
            for (var n = 1; n <= Most && first is null; n++)
            {
                await using var vault = new VaultProjection();
                await vault.IngestAsync(new VaultSnapshot([Sample], [.. documents.Take(n)]), ct);
                await vault.ThresholdsSelected.WaitAsync(ct);
                // Asked as a person fills in the next request: its words and 부서 in, 담당 not yet chosen.
                var next = documents[n].Values;
                var asked = new Dictionary<string, JsonElement> { ["요청"] = next["요청"], ["부서"] = next["부서"] };
                var suggestion = await vault.SuggestAsync(new SuggestRequest("sample@1", "담당", asked), ct);
                if (suggestion?.Value is not null) first = n;
            }
            offered.Add(first ?? -1);
        }
        await Measurement.ReportAsync(
            $"sample first suggestion — {shape}: saved before the first offer, 5 seeds = [{string.Join(", ", offered)}] (−1: none by {Most})", ct);
    }

    /// <summary>
    /// As the app goes: one vault, each request asked about as it is filled in, then saved — the thresholds chosen again
    /// as the confirmed grow by a tenth, so a request meets the history as it is by then.
    /// </summary>
    [Theory]
    [InlineData("department")]
    [InlineData("mostly")]
    [InlineData("words")]
    public async Task Measures_the_saved_requests_before_the_first_suggestion_as_the_app_goes(string shape)
    {
        Assert.SkipUnless(Environment.GetEnvironmentVariable("LOWLINE_PERF") == "1", "set LOWLINE_PERF=1 to measure");
        var ct = TestContext.Current.CancellationToken;
        const int Most = 120;
        var offered = new List<int>();
        foreach (var seed in Enumerable.Range(1, 5))
        {
            var random = new Random(seed);
            var documents = Enumerable.Range(0, Most + 1).Select(i => Request(shape, i, random)).ToArray();
            int? first = null;
            await using var vault = new VaultProjection();
            await vault.IngestAsync(new VaultSnapshot([Sample], []), ct);
            for (var n = 0; n <= Most && first is null; n++)
            {
                var next = documents[n].Values;
                var asked = new Dictionary<string, JsonElement> { ["요청"] = next["요청"], ["부서"] = next["부서"] };
                var suggestion = await vault.SuggestAsync(new SuggestRequest("sample@1", "담당", asked), ct);
                if (suggestion?.Value is not null) { first = n; break; }
                await vault.IngestAsync(new VaultSnapshot([Sample], [.. documents.Take(n + 1)]), ct);
                await vault.ThresholdsSelected.WaitAsync(ct);
            }
            offered.Add(first ?? -1);
        }
        await Measurement.ReportAsync(
            $"sample first suggestion as the app goes — {shape}: saved before the first offer, 5 seeds = [{string.Join(", ", offered)}] (−1: none by {Most})", ct);
    }
}
