using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Lowline.Host.Tests;

public sealed class QueryPlansTests
{
    /// <summary>
    /// Cases with the plans the app's own reading gave before it moved here: the same reply, columns, day and question
    /// read the same, key for key — what the app tells apart by which keys are there included.
    /// </summary>
    public static TheoryData<string> Plans() => [.. Fixture()["plans"]!.AsArray().Select(c => c!["name"]!.GetValue<string>())];

    public static TheoryData<string> Periods() => [.. Fixture()["periods"]!.AsArray().Select(c => c!["name"]!.GetValue<string>())];

    private static JsonObject Fixture() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "query-plan-cases.json")))!.AsObject();

    private static DateOnly Day(JsonNode? day) => DateOnly.ParseExact(day!.GetValue<string>(), "yyyy-MM-dd", CultureInfo.InvariantCulture);

    [Theory]
    [MemberData(nameof(Plans))]
    public void Reads_a_reply_as_the_app_read_it(string name)
    {
        var found = Fixture()["plans"]!.AsArray().Single(c => c!["name"]!.GetValue<string>() == name)!;
        var request = new QueryPlanRequest(
            found["reply"]!.GetValue<string>(),
            found["columns"].Deserialize<List<PlanColumn>>(JsonSerializerOptions.Web)!,
            found["referring"].Deserialize<List<PlanReferring>>(JsonSerializerOptions.Web),
            found["question"]?.GetValue<string>());

        var read = QueryPlans.Read(request, Day(found["today"]));

        Assert.True(JsonNode.DeepEquals(found["read"], read), $"expected {found["read"]!.ToJsonString()}\n read {read.ToJsonString()}");
    }

    [Theory]
    [MemberData(nameof(Periods))]
    public void Knows_each_period_by_the_calendar(string name)
    {
        var found = Fixture()["periods"]!.AsArray().Single(c => c!["name"]!.GetValue<string>() == name)!;

        var days = QueryPlans.PeriodDays(found["period"]!.GetValue<string>(), Day(found["today"]));

        var expected = found["days"];
        if (expected is null) Assert.Null(days);
        else Assert.Equal((Day(expected["from"]), Day(expected["to"])), days);
    }

    [Fact]
    public void Tells_the_model_the_conditions_and_periods_a_reply_is_read_by()
    {
        var told = ChatQuery.Instructions("# 방문\n@원인: [select options=\"부품,설정\"]", new DateOnly(2026, 10, 14));

        Assert.Contains("조건은 `equal`(같음), `contains`(글에 포함), `atLeast`(이상), `atMost`(이하), `empty`(비어 있음, 값 없이), `period`(날짜 칸의 기간).", told);
        Assert.Contains("값은 `today`, `yesterday`, `this-week`, `last-week`, `this-month`, `last-month`, `this-year`, `last-year` 중 하나.", told);
    }

    [Fact]
    public void Asks_the_vault_each_condition_but_a_period_as_its_own()
    {
        foreach (var op in QueryOp.All.Where(o => o.Vault is not null))
            Assert.Equal(op.Vault, new ColumnFilter("지역", op.Name, "서울").ToFieldFilter().Operator);
        Assert.Throws<ArgumentException>(() => new ColumnFilter("방문일", "period", "today").ToFieldFilter());
    }
}
