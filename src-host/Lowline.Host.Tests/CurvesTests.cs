using System.Text.Json;

namespace Lowline.Host.Tests;

public sealed class CurvesTests
{
    private static readonly TemplateSnapshot Intake = Templates.Of("intake@1",
    [
        new TemplateField("요청", "textarea"),
        new TemplateField("부서", "text"),
        new TemplateField("담당", "select"),
        new TemplateField("긴급", "select"),
    ], Suggest: ["담당", "긴급"]);

    private static DocumentSnapshot Document(string path) =>
        new(path, "intake@1", new Dictionary<string, JsonElement>());

    private static SuggestionEvent Event(int minute, string doc, string field, string kind, string? template = null, string? source = null) =>
        new($"2026-09-29T10:{minute:00}:00.000Z", doc, field, kind, "장비", template, source);

    [Fact]
    public void Counts_each_source_of_suggestions_apart_so_each_can_be_read_against_its_promise()
    {
        var events = new List<SuggestionEvent>
        {
            Event(0, "문서/1.md", "담당", "accept", source: "key"),
            Event(1, "문서/1.md", "담당", "accept", source: "key"),
            Event(2, "문서/1.md", "담당", "accept", source: "memory"),
            Event(3, "문서/1.md", "담당", "correct", source: "memory"),
            Event(4, "문서/1.md", "담당", "reject", source: "memory"),
            // Recorded before the source was handed over: in the totals, under no source.
            Event(5, "문서/1.md", "담당", "accept"),
        };

        var curve = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md")], events)).Single(c => c.Field == "담당");

        Assert.Equal((4, 1, 1), (curve.Accepted, curve.Corrected, curve.Rejected));
        Assert.Equal([("key", 2, 2), ("memory", 3, 1)], curve.BySource!.Select(s => (s.Source, s.Decided, s.Accepted)));
    }

    [Fact]
    public void Counts_what_people_did_with_values_another_program_proposed_apart_from_the_curve()
    {
        var events = new List<SuggestionEvent>
        {
            Event(0, "문서/1.md", "담당", "accept", source: "key"),
            Event(1, "문서/1.md", "담당", "reject", source: "proposed"),
            Event(2, "문서/1.md", "담당", "reject", source: "proposed"),
        };

        var curve = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md")], events)).Single(c => c.Field == "담당");

        Assert.Equal((1, 0, 0), (curve.Accepted, curve.Corrected, curve.Rejected));
        Assert.Equal([1.0], curve.Points.Select(p => p.Rate));
        Assert.Equal([("key", 1, 1), ("proposed", 2, 0)], curve.BySource!.Select(s => (s.Source, s.Decided, s.Accepted)));
    }

    [Fact]
    public void Does_not_count_what_was_decided_before_the_field_is_learned_from()
    {
        var events = new List<SuggestionEvent>
        {
            Event(0, "문서/1.md", "담당", "reject", source: "key") with { Unlearned = true },
            Event(1, "문서/1.md", "담당", "correct", source: "key") with { Unlearned = true },
            Event(2, "문서/2.md", "담당", "accept", source: "key"),
        };

        var curve = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md"), Document("문서/2.md")], events))
            .Single(c => c.Field == "담당");

        Assert.Equal((1, 0, 0), (curve.Accepted, curve.Corrected, curve.Rejected));
        Assert.Equal([1.0], curve.Points.Select(p => p.Rate));
    }

    [Fact]
    public void Takes_each_rate_over_the_latest_decisions_in_order()
    {
        var kinds = new[] { "reject", "correct", "accept", "accept" };
        var events = kinds.Select((k, i) => Event(i, "문서/1.md", "담당", k)).Reverse().ToList();

        var curve = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md")], events)).Single(c => c.Field == "담당");

        Assert.Equal(("intake@1", "담당", 2, 1, 1), (curve.Template, curve.Field, curve.Accepted, curve.Corrected, curve.Rejected));
        Assert.Equal([0.0, 0.0, 1 / 3.0, 0.5], curve.Points.Select(p => p.Rate));
        Assert.Equal([1, 2, 3, 4], curve.Points.Select(p => p.N));
    }

    [Fact]
    public void Forgets_decisions_older_than_the_window()
    {
        var events = Enumerable.Range(0, Curves.Window)
            .Select(i => Event(i, "문서/1.md", "담당", "reject"))
            .Append(Event(Curves.Window, "문서/1.md", "담당", "accept"))
            .Append(Event(Curves.Window + 1, "문서/1.md", "담당", "accept"))
            .ToList();

        var curve = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md")], events)).Single(c => c.Field == "담당");

        Assert.Equal(2.0 / Curves.Window, curve.Points[^1].Rate, 6);
    }

    [Fact]
    public void Places_an_event_by_its_template_even_when_its_document_is_gone_and_ignores_other_fields()
    {
        var events = new List<SuggestionEvent>
        {
            Event(0, "문서/옛이름.md", "담당", "accept", template: "intake@1"),
            Event(1, "문서/사라짐.md", "담당", "accept"),
            Event(2, "문서/1.md", "요청", "accept"),
            Event(3, "문서/1.md", "긴급", "correct"),
        };

        var curves = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md")], events));

        Assert.Equal([("담당", 1), ("긴급", 1)], curves.Select(c => (c.Field, c.Points.Count)));
    }

    [Fact]
    public void Lists_every_judgment_field_even_before_any_decision_about_it()
    {
        // Documents imported or saved without a suggestion shown: nothing decided yet, and each field still listed
        // — its replay is what there is to show until the first decision.
        var curves = Curves.Compute(new VaultSnapshot([Intake], [Document("문서/1.md")], []));

        Assert.Equal([("담당", 0), ("긴급", 0)], curves.Select(c => (c.Field, c.Points.Count)));
        Assert.All(curves, c => Assert.Equal((0, 0, 0), (c.Accepted, c.Corrected, c.Rejected)));
    }

    [Fact]
    public async Task Says_why_a_field_has_no_replay_while_its_history_is_short()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var vault = new VaultProjection();
        await vault.IngestAsync(new VaultSnapshot([Intake], [Document("문서/1.md")], []), ct);

        var curve = (await vault.CurvesAsync(ct)).Single(c => c.Field == "담당");

        Assert.Null(curve.Replay);
        Assert.Equal(NoReplay.Few, curve.WhyNoReplay);
    }

    [Fact]
    public async Task Carries_how_the_fields_history_did_on_replay_once_its_threshold_is_chosen()
    {
        var ct = TestContext.Current.CancellationToken;
        var documents = Enumerable.Range(1, 15).Select(i => new DocumentSnapshot($"문서/{i}.md", "intake@1",
            JsonSerializer.Deserialize<Dictionary<string, JsonElement>>($$"""{"요청": "노트북 배터리 문제 {{i}}", "부서": "영업", "담당": "장비"}""")!,
            Modified: i)).ToList();
        await using var vault = new VaultProjection();
        // Saved or imported, with no suggestion decided yet: the replay is there before the first decision.
        await vault.IngestAsync(new VaultSnapshot([Intake], documents, []), ct);
        await vault.ThresholdsSelected.WaitAsync(ct);

        var curve = (await vault.CurvesAsync(ct)).Single(c => c.Field == "담당");
        Assert.Empty(curve.Points);
        var replay = curve.Replay;

        Assert.NotNull(replay);
        Assert.Null(curve.WhyNoReplay);
        Assert.Equal(14, replay.Lookups); // every document but the first is asked of the ones before it
        Assert.InRange(replay.AnswerRate, 0, 1);
        Assert.True(replay.Precision >= Suggestions.TargetPrecision);
    }

    [Theory]
    [InlineData(100, 64, true)]
    [InlineData(100, 65, false)] // the target less 0.15: not far enough under
    [InlineData(99, 0, false)] // too few to judge
    public async Task Says_when_a_fields_latest_suggestions_fell_far_short_of_the_target(int decided, int right, bool said)
    {
        var ct = TestContext.Current.CancellationToken;
        // Every other wrong one was held back and checked; the rest were shown and changed.
        var documents = Enumerable.Range(0, decided).Select(i => new DocumentSnapshot($"문서/{i}.md", "intake@1",
            JsonSerializer.Deserialize<Dictionary<string, JsonElement>>($$"""{"부서": "영업", "담당": "{{(i < right ? "장비" : "총무")}}"}""")!,
            Modified: i + 1)).ToList();
        var events = documents.Select((d, i) => new SuggestionEvent(
            $"2026-10-01T{i / 60:00}:{i % 60:00}:00.000Z", d.Identity, "담당", i < right ? "accept" : i % 2 == 0 ? "correct" : SuggestionMode.Check,
            "장비", "intake@1", "key", i >= right && i % 2 != 0 ? 0.05 : null)).ToList();
        await using var vault = new VaultProjection();
        await vault.IngestAsync(new VaultSnapshot([Intake], documents, events), ct);

        var curves = await vault.CurvesAsync(ct);

        Assert.Equal(said ? new FieldUnkept(right, 100, Suggestions.TargetPrecision) : null, curves.Single(c => c.Field == "담당").Unkept);
        Assert.Null(curves.Single(c => c.Field == "긴급").Unkept);
    }

    [Fact]
    public async Task Says_nothing_of_suggestions_made_before_the_field_is_learned_from()
    {
        var ct = TestContext.Current.CancellationToken;
        // The latest 100 suggestions fell far short, as above; then the template came to learn 담당 from a later revision
        // than they were made under, and the same vault is read again with what it wrote marked.
        var documents = Enumerable.Range(0, 100).Select(i => new DocumentSnapshot($"문서/{i}.md", "intake@1",
            JsonSerializer.Deserialize<Dictionary<string, JsonElement>>($$"""{"부서": "영업", "담당": "{{(i < 64 ? "장비" : "총무")}}"}""")!,
            Modified: i + 1)).ToList();
        var events = documents.Select((d, i) => new SuggestionEvent(
            $"2026-10-01T{i / 60:00}:{i % 60:00}:00.000Z", d.Identity, "담당", i < 64 ? "accept" : "correct", "장비", "intake@1", "key")).ToList();
        await using var vault = new VaultProjection();
        await vault.IngestAsync(new VaultSnapshot([Intake], documents, events), ct);
        Assert.NotNull((await vault.CurvesAsync(ct)).Single(c => c.Field == "담당").Unkept);

        await vault.IngestAsync(new VaultSnapshot(
            [Intake], [.. documents.Select(d => d with { Unlearned = ["담당"] })], [.. events.Select(e => e with { Unlearned = true })]), ct);
        var curve = (await vault.CurvesAsync(ct)).Single(c => c.Field == "담당");

        Assert.Null(curve.Unkept);
        Assert.Empty(curve.Points);
    }

    [Fact]
    public async Task Settles_a_document_moved_to_the_revision_now_as_entered_not_by_suggestions_made_before()
    {
        var ct = TestContext.Current.CancellationToken;
        // Every document was moved to the revision now and saved: what they hold is learned. The suggestions made under the
        // earlier revision fell far short, but they say nothing of the values the documents hold now.
        var documents = Enumerable.Range(0, 100).Select(i => new DocumentSnapshot($"문서/{i}.md", "intake@1",
            JsonSerializer.Deserialize<Dictionary<string, JsonElement>>($$"""{"부서": "영업", "담당": "{{(i < 64 ? "장비" : "총무")}}"}""")!,
            Modified: i + 1)).ToList();
        var events = documents.Select((d, i) => new SuggestionEvent(
            $"2026-10-01T{i / 60:00}:{i % 60:00}:00.000Z", d.Identity, "담당", i < 64 ? "accept" : "correct", "장비", "intake@1", "key",
            Unlearned: true)).ToList();
        await using var vault = new VaultProjection();
        await vault.IngestAsync(new VaultSnapshot([Intake], documents, events), ct);

        Assert.Null((await vault.CurvesAsync(ct)).Single(c => c.Field == "담당").Unkept);
    }
}

