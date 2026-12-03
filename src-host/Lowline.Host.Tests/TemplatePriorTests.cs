using System.Text.Json;
using System.Text.Json.Nodes;

namespace Lowline.Host.Tests;

/// <summary>
/// A template carrying a prior for a judgment field (front matter `lowline.prior`): thresholds measured on records kept
/// elsewhere answer the field until its own thresholds stand, and each answer says where its promise was measured.
/// </summary>
public sealed class TemplatePriorTests
{
    private static readonly TemplateSnapshot Intake = Templates.Of("intake@1",
    [
        new TemplateField("요청", "textarea"),
        new TemplateField("부서", "text"),
        new TemplateField("담당", "select"),
    ], Suggest: ["담당"]);

    private const string Source = "견본 기록 30건";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static IReadOnlyDictionary<string, JsonElement> Values(string json) =>
        JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(json)!;

    private static readonly string[] Words = ["사과", "기차", "구름", "연필", "바다", "시계", "우산", "나무", "모자", "종이"];
    private static readonly Dictionary<string, string> Owners = new() { ["영업"] = "장비", ["개발"] = "인사", ["인사"] = "총무" };
    private static readonly string[] Departments = [.. Owners.Keys];

    /// <summary>Requests, no two alike, where 부서 decides 담당.</summary>
    internal static DocumentSnapshot[] Decided(int count, int from = 0, string template = "intake@1") =>
    [
        .. Enumerable.Range(from, count).Select(i => new DocumentSnapshot($"문서/{i}.md", template,
            Values($$"""{"요청": "{{Words[i % 10]}} {{Words[i / 10 * 3 % 10]}} {{i}}", "부서": "{{Departments[i % 3]}}", "담당": "{{Owners[Departments[i % 3]]}}"}"""),
            Modified: i)),
    ];

    private static readonly SuggestRequest Asked = new("intake@1", "담당", Values("""{"요청": "새 요청", "부서": "영업"}"""));

    /// <summary>The prior a sample vault of thirty such requests measures for 담당.</summary>
    internal static async Task<string> SamplePrior()
    {
        using var sample = await Suggestions.BuildAsync(new VaultSnapshot([Intake], Decided(30)), Ct);
        await sample.ApplyAsync(await sample.SelectThresholdsAsync(Ct), Ct);
        return sample.PriorOf("intake@1", "담당", Source) ?? throw new InvalidOperationException("the sample's thresholds do not stand");
    }

    /// <summary>The template carrying <paramref name="prior"/> for 담당, as the UI sends it — without its own `field`.</summary>
    private static TemplateSnapshot Carrying(string prior) => Carrying(Intake, prior);

    /// <summary><paramref name="template"/> carrying <paramref name="prior"/> for its 담당, as the UI sends it.</summary>
    internal static TemplateSnapshot Carrying(TemplateSnapshot template, string prior)
    {
        var written = JsonNode.Parse(prior)!.AsObject();
        written.Remove("field");
        written["field"] = "담당";
        return template with { Prior = new Dictionary<string, JsonElement> { ["담당"] = JsonSerializer.SerializeToElement(written) } };
    }

    [Fact]
    public async Task A_template_prior_answers_a_field_before_its_own_thresholds_stand_and_says_where_it_was_measured()
    {
        var prior = await SamplePrior();
        using var own = await Suggestions.BuildAsync(new VaultSnapshot([Intake], Decided(4)), Ct);
        Assert.Null((await own.SuggestAsync(Asked, Ct))?.Value); // four documents choose no thresholds of their own

        using var carried = await Suggestions.BuildAsync(new VaultSnapshot([Carrying(prior)], Decided(4)), Ct);
        var suggestion = await carried.SuggestAsync(Asked, Ct);
        Assert.Equal("장비", suggestion?.Value);
        Assert.Equal(Source, suggestion?.Prior);
        Assert.Equal(Source, carried.Report("intake@1", "담당")?.Prior?.Source);
        Assert.Null(carried.Report("intake@1", "담당")?.Key); // the field's own thresholds are not said to stand
        Assert.Null(carried.WhyPriorRefused("intake@1", "담당"));
    }

    [Fact]
    public async Task A_template_prior_is_not_used_once_the_fields_own_thresholds_stand()
    {
        var prior = await SamplePrior();
        using var carried = await Suggestions.BuildAsync(new VaultSnapshot([Carrying(prior)], Decided(30, from: 100)), Ct);
        await carried.ApplyAsync(await carried.SelectThresholdsAsync(Ct), Ct);
        var suggestion = await carried.SuggestAsync(Asked, Ct);
        Assert.Equal("장비", suggestion?.Value);
        Assert.Null(suggestion?.Prior);
        Assert.NotNull(carried.Report("intake@1", "담당")?.Key);
        Assert.Null(carried.Report("intake@1", "담당")?.Prior);
    }

    [Fact]
    public async Task A_template_prior_measured_on_another_score_scale_is_left_out_and_says_why()
    {
        var written = JsonNode.Parse(await SamplePrior())!.AsObject();
        written["scale"] = 99;
        using var carried = await Suggestions.BuildAsync(new VaultSnapshot([Carrying(written.ToJsonString())], Decided(4)), Ct);
        Assert.Null((await carried.SuggestAsync(Asked, Ct))?.Value);
        Assert.Equal(PriorRefused.Scale, carried.WhyPriorRefused("intake@1", "담당"));
        Assert.Null(carried.Report("intake@1", "담당")?.Prior);
    }

    [Fact]
    public async Task A_template_prior_keyed_on_a_field_the_template_does_not_have_is_left_out_and_says_why()
    {
        var written = JsonNode.Parse(await SamplePrior())!.AsObject();
        written["keyFields"] = new JsonArray("없는 칸");
        using var carried = await Suggestions.BuildAsync(new VaultSnapshot([Carrying(written.ToJsonString())], Decided(4)), Ct);
        Assert.Equal(PriorRefused.DoesNotFit, carried.WhyPriorRefused("intake@1", "담당"));
        Assert.Null(carried.Report("intake@1", "담당")?.Prior);
    }

    [Theory]
    [InlineData("""{"field": "담당", "promises": {"source": "견본", "records": 3}}""")]
    [InlineData("""{"field": "담당", "scale": 1, "keyThreshold": "높음", "promises": {"source": "견본", "records": 3}}""")]
    public async Task A_template_prior_the_engine_cannot_read_is_left_out_and_the_rest_of_the_vault_still_suggests(string written)
    {
        var other = Intake with { Ref = "other@1" };
        using var built = await Suggestions.BuildAsync(
            new VaultSnapshot([Carrying(written), other], [.. Decided(4), .. Decided(30, from: 100, template: "other@1")]), Ct);
        Assert.Equal(PriorRefused.Unreadable, built.WhyPriorRefused("intake@1", "담당"));
        Assert.Null(built.Report("intake@1", "담당")?.Prior);
        await built.ApplyAsync(await built.SelectThresholdsAsync(Ct), Ct);
        Assert.Equal("장비", (await built.SuggestAsync(Asked with { Template = "other@1" }, Ct))?.Value);
    }

    [Fact]
    public async Task A_field_answered_from_a_template_prior_is_said_to_be_choosing_while_its_own_thresholds_are_chosen()
    {
        var prior = await SamplePrior();
        using var built = await Suggestions.BuildAsync(new VaultSnapshot([Carrying(prior)], Decided(30, from: 100)), Ct);
        Assert.NotNull(built.Report("intake@1", "담당")?.Prior);
        Assert.Equal(NoReplay.Pending, built.WhyNoReplay("intake@1", "담당"));
    }

    [Fact]
    public async Task A_template_prior_taken_away_leaves_no_trace_in_the_next_build()
    {
        var prior = await SamplePrior();
        using var carried = await Suggestions.BuildAsync(new VaultSnapshot([Carrying(prior)], Decided(4)), Ct);
        Assert.Equal(Source, (await carried.SuggestAsync(Asked, Ct))?.Prior);

        using var without = await Suggestions.BuildAsync(new VaultSnapshot([Intake], Decided(4)), Ct, previous: carried);
        Assert.Null((await without.SuggestAsync(Asked, Ct))?.Value);
        Assert.Null(without.Report("intake@1", "담당")?.Prior);
    }

    [Fact]
    public async Task A_template_prior_for_a_field_that_is_not_judged_is_not_handed_to_the_engine()
    {
        var prior = await SamplePrior();
        var template = Carrying(prior) with { Suggest = ["부서"] };
        using var built = await Suggestions.BuildAsync(new VaultSnapshot([template], Decided(4)), Ct);
        Assert.Null(built.WhyPriorRefused("intake@1", "담당"));
        Assert.Null(built.Report("intake@1", "담당"));
    }

    [Fact]
    public async Task The_learning_view_reads_the_prior_a_field_is_answered_from()
    {
        var prior = await SamplePrior();
        await using var vault = new VaultProjection();
        var decided = Decided(4);
        await vault.IngestAsync(new VaultSnapshot([Carrying(prior)], decided,
            [new SuggestionEvent("2026-11-18T00:00:00Z", decided[0].Identity, "담당", "accept", "장비", "intake@1", SuggestionMode.Key)]), Ct);
        await vault.ThresholdsSelected.WaitAsync(Ct);
        var curve = Assert.Single(await vault.CurvesAsync(Ct), c => c.Field == "담당");
        Assert.Equal(new FieldPrior(Source, 30, curve.Prior?.Promise), curve.Prior);
        Assert.NotNull(curve.Prior?.Promise);
    }
}
