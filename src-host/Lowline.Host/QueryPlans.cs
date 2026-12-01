using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Formbase.Core.Query;

namespace Lowline.Host;

/// <summary>
/// A column a question's plan may name, as the app projects it from the template: its name, what the form shows for it,
/// its Formdown type, its choices and what the form shows for a choice whose text differs from its value, and the
/// template whose documents its value names when it refers to some.
/// </summary>
public sealed record PlanColumn(
    string Name, string Label, string Type, IReadOnlyList<string>? Options = null,
    IReadOnlyDictionary<string, string>? OptionLabels = null, string? Reference = null);

/// <summary>
/// A template whose documents refer to the one asked about, as a question may count it: its reference (<c>id@version</c>),
/// its name as the vault shows it, its fields that name the asked template's documents, and the columns its documents
/// are counted by.
/// </summary>
public sealed record PlanReferring(string Ref, string Name, IReadOnlyList<string> Via, IReadOnlyList<PlanColumn> Columns);

/// <summary>
/// A model's reply to a question about a template's documents, to be read as a count to make: checked against the
/// columns the asked template is counted by, the templates whose documents refer to it, and the question itself.
/// </summary>
public sealed record QueryPlanRequest(
    string Reply, IReadOnlyList<PlanColumn> Columns, IReadOnlyList<PlanReferring>? Referring = null, string? Question = null);

/// <summary>
/// The conditions a question's plan may put on a template's documents — what the model is told, what a reply is checked
/// against, and what the vault asks — in one list. <see cref="Vault"/> is how the vault asks it; a condition without one
/// is the plan's own and becomes others before it reaches the vault (a <c>period</c> becomes its first and last day).
/// </summary>
public sealed record QueryOp(string Name, string Said, FilterOperator? Vault)
{
    public static readonly IReadOnlyList<QueryOp> All =
    [
        new("equal", "같음", FilterOperator.Equal),
        new("contains", "글에 포함", FilterOperator.Contains),
        new("atLeast", "이상", FilterOperator.GreaterThanOrEqual),
        new("atMost", "이하", FilterOperator.LessThanOrEqual),
        new("empty", "비어 있음, 값 없이", FilterOperator.IsNull),
        new("period", "날짜 칸의 기간", null),
    ];

    /// <summary>The condition named <paramref name="name"/> as the vault asks it; null for any other.</summary>
    public static FilterOperator? VaultOf(string name) => All.FirstOrDefault(o => o.Name == name)?.Vault;
}

/// <summary>Why a reply is not a plan to count — the words the UI branches on.</summary>
public static class QueryProblem
{
    /// <summary>The reply holds no JSON object.</summary>
    public const string NoPlan = "no-plan";

    /// <summary>It counts <c>of</c> a template that does not refer to the one asked about (<c>template</c> says which).</summary>
    public const string UnknownTemplate = "unknown-template";

    /// <summary>It names a field the template has not (<c>field</c> says which, as the reply put it).</summary>
    public const string UnknownField = "unknown-field";

    /// <summary>It puts a condition on a field that cannot be asked of it (<c>field</c>).</summary>
    public const string BadFilter = "bad-filter";
}

/// <summary>
/// What a model's reply asks to count, checked against the template before the vault counts it — the model never writes
/// a number, and what it asks is the app's to judge. A plan names the documents a reference field keeps as the model said
/// them; which document a name is belongs to the vault the app read, and the app turns it into the document's id.
/// </summary>
public static partial class QueryPlans
{
    /// <summary>
    /// The spans of time a question names relative to today. The model says which one; the app works out its days, so a
    /// small model's date arithmetic is never what is counted. A week starts on Monday.
    /// </summary>
    public static readonly IReadOnlyList<string> Periods =
        ["today", "yesterday", "this-week", "last-week", "this-month", "last-month", "this-year", "last-year"];

    private static readonly string[] DateTypes = ["date", "datetime-local"];

    /// <summary>The field types a sum adds up: what the projection keeps as a number.</summary>
    private static readonly string[] NumberTypes = ["number", "range"];

    /// <summary>
    /// Whether a question asks about something left blank: a condition that a field is empty is kept only then. A small
    /// model adds one to questions that never said so ("accidents per aircraft kind" counted only where the damage is
    /// blank); what was counted is said in words either way.
    /// </summary>
    [GeneratedRegex("비어|비었|빈 |빈칸|공란|없는|없이|없고|안 적|안 쓴|안 채|미입력|미기재|누락|blank|empty|missing", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AsksBlank();

    [GeneratedRegex(@"```[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)```")]
    private static partial Regex Fenced();

    [GeneratedRegex(@"^([0-9]{4})-(0[1-9]|1[0-2])\z")]
    private static partial Regex Month();

    [GeneratedRegex(@"^[0-9]{4}\z")]
    private static partial Regex Year();

    [GeneratedRegex(@"\s*\([^)]*\)\s*")]
    private static partial Regex Parenthesised();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    /// <summary>
    /// The first and last day of <paramref name="period"/> on the calendar <paramref name="today"/> is a day of — or of a
    /// month named <c>YYYY-MM</c>, or a year <c>YYYY</c>; null for anything else.
    /// </summary>
    public static (DateOnly From, DateOnly To)? PeriodDays(string period, DateOnly today)
    {
        if (Month().Match(period) is { Success: true } month)
        {
            var year = int.Parse(month.Groups[1].Value, CultureInfo.InvariantCulture);
            if (year < 1) return null;
            var first = new DateOnly(year, int.Parse(month.Groups[2].Value, CultureInfo.InvariantCulture), 1);
            return (first, first.AddMonths(1).AddDays(-1));
        }
        if (Year().IsMatch(period))
        {
            var year = int.Parse(period, CultureInfo.InvariantCulture);
            return year < 1 ? null : (new DateOnly(year, 1, 1), new DateOnly(year, 12, 31));
        }
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        var thisMonth = new DateOnly(today.Year, today.Month, 1);
        return period switch
        {
            "today" => (today, today),
            "yesterday" => (today.AddDays(-1), today.AddDays(-1)),
            "this-week" => (monday, monday.AddDays(6)),
            "last-week" => (monday.AddDays(-7), monday.AddDays(-1)),
            "this-month" => (thisMonth, thisMonth.AddMonths(1).AddDays(-1)),
            "last-month" => (thisMonth.AddMonths(-1), thisMonth.AddDays(-1)),
            "this-year" => (new DateOnly(today.Year, 1, 1), new DateOnly(today.Year, 12, 31)),
            "last-year" => (new DateOnly(today.Year - 1, 1, 1), new DateOnly(today.Year - 1, 12, 31)),
            _ => null,
        };
    }

    /// <summary>
    /// What <paramref name="request"/>'s reply asks to count, checked: <c>{ plan }</c>, <c>{ unanswerable }</c>, or
    /// <c>{ problem }</c> with what it names — only the keys that say something. Each field named is one the template has
    /// (by name, or by its label), each condition one of <see cref="QueryOp.All"/>, a value where it needs one — a choice
    /// field's value one of its choices. A field named twice to count by counts once. A <c>period</c> of a date field —
    /// one of <see cref="Periods"/> relative to <paramref name="today"/>, a month, a year — becomes its first and last day;
    /// of a date-and-time field, from the start of the first to the end of the last. A reply that counts <c>of</c> another
    /// template counts one of the referring templates — by its name, its id or its reference — and is checked against
    /// that template's columns instead; one that counts by fields only one referring template has counts that one. Given
    /// the question, a condition that a field is empty is kept only when the question speaks of something blank, and one
    /// that a choice field holds a choice only when the question names that choice. A <c>sum</c> names a number field;
    /// one of another kind — a model adding up a date where the question asked how many — is left out. A choice put on a
    /// choice field that does not have it is asked of the one field that does.
    /// </summary>
    public static JsonObject Read(QueryPlanRequest request, DateOnly today)
    {
        if (ObjectOf(request.Reply) is not { } asked) return Problem(QueryProblem.NoPlan);
        if (asked.TryGetProperty("unanswerable", out var unanswerable) && unanswerable.ValueKind == JsonValueKind.String)
            return new JsonObject { ["unanswerable"] = unanswerable.GetString() };
        var columns = request.Columns;
        var referring = request.Referring ?? [];
        var groupBys = Items(asked, "groupBy");
        var conditions = Items(asked, "filters");
        var askedSum = Given(asked, "sum");

        PlanReferring? counted = null;
        if (Given(asked, "of") is { } askedOf)
        {
            var wanted = Trim(Text(askedOf));
            counted = referring.FirstOrDefault(r => r.Name == wanted || TemplateId(r.Ref) == wanted || r.Ref == wanted);
            if (counted is null) return Problem(QueryProblem.UnknownTemplate, "template", wanted);
        }
        else
        {
            // A reply that counts by fields the asked template does not have, all of them one referring template's, counts
            // that template's documents — said as counted, so a question taken the wrong way is seen for what it counted.
            List<JsonElement?> used =
            [
                .. groupBys.Select(g => (JsonElement?)g),
                .. conditions.Select(c => c.ValueKind == JsonValueKind.Object && c.TryGetProperty("field", out var f) ? f : (JsonElement?)null),
                .. askedSum is { } s ? [s] : Array.Empty<JsonElement?>(),
            ];
            if (used.Any(name => ColumnOf(columns, name) is null))
            {
                var holding = referring.Where(r => used.All(name => ColumnOf(r.Columns, name, r.Via) is not null)).ToList();
                if (holding.Count == 1) counted = holding[0];
            }
        }
        var fields = counted?.Columns ?? columns;
        PlanColumn? Named(JsonElement? text) => ColumnOf(fields, text, counted?.Via);

        var groupBy = new List<string>();
        foreach (var name in groupBys)
        {
            if (Named(name) is not { } field) return Problem(QueryProblem.UnknownField, "field", Text(name));
            if (!groupBy.Contains(field.Name)) groupBy.Add(field.Name);
        }

        var filters = new JsonArray();
        void Keep(string column, string op, string value) => filters.Add(new JsonObject { ["column"] = column, ["op"] = op, ["value"] = value });
        foreach (var condition in conditions)
        {
            JsonElement? name = null, op = null, value = null;
            if (condition.ValueKind == JsonValueKind.Object)
            {
                if (condition.TryGetProperty("field", out var n)) name = n;
                if (condition.TryGetProperty("op", out var o)) op = o;
                if (condition.TryGetProperty("value", out var v)) value = v;
            }
            if (Named(name) is not { } field) return Problem(QueryProblem.UnknownField, "field", Text(name));
            if (op is not { ValueKind: JsonValueKind.String } || QueryOp.All.All(o => o.Name != op.Value.GetString()))
                return Problem(QueryProblem.BadFilter, "field", field.Name);
            var opName = op.Value.GetString()!;
            if (opName == "empty")
            {
                if (request.Question is null || AsksBlank().IsMatch(request.Question)) Keep(field.Name, opName, "");
                continue;
            }
            var text = value switch
            {
                { ValueKind: JsonValueKind.Number } number => Number(number),
                { ValueKind: JsonValueKind.String } said => Trim(said.GetString()!),
                _ => "",
            };
            if (text.Length == 0) return Problem(QueryProblem.BadFilter, "field", field.Name);
            if (opName == "period")
            {
                if ((DateTypes.Contains(field.Type) ? PeriodDays(text, today) : null) is not { } days)
                    return Problem(QueryProblem.BadFilter, "field", field.Name);
                var (from, to) = days;
                var timed = field.Type == "datetime-local";
                Keep(field.Name, "atLeast", timed ? $"{Day(from)}T00:00" : Day(from));
                Keep(field.Name, "atMost", timed ? $"{Day(to)}T23:59:59" : Day(to));
                continue;
            }
            var choosing = opName == "equal" && Choices(field).Count > 0;
            // A choice put on a choice field that does not have it ("Risk 1 (High)" on the inspection's kind) is asked of the
            // one field that does — when only one does; when two do, which was meant is not known and it stays refused.
            if (choosing && !Choices(field).Contains(text))
            {
                var owners = fields.Where(f => Choices(f).Contains(text)).ToList();
                if (owners.Count == 1) field = owners[0];
            }
            // A choice the question never names is the model's own addition ("accidents per aircraft kind" counted only where
            // the damage was substantial): left out, as an unasked blank is.
            if (choosing && Choices(field).Count > 0 && request.Question is not null && !NamesChoice(request.Question, text, field)) continue;
            if (choosing && !Choices(field).Contains(text)) return Problem(QueryProblem.BadFilter, "field", field.Name);
            Keep(field.Name, opName, text);
        }

        string? sum = null;
        if (askedSum is { } summed)
        {
            if (Named(summed) is not { } field) return Problem(QueryProblem.UnknownField, "field", Text(summed));
            if (NumberTypes.Contains(field.Type)) sum = field.Name;
        }
        var plan = new JsonObject { ["groupBy"] = new JsonArray([.. groupBy.Select(g => (JsonNode?)g)]), ["filters"] = filters };
        if (asked.TryGetProperty("top", out var top) && top.ValueKind == JsonValueKind.Number
            && top.GetDouble() is var t && double.IsFinite(t) && t == Math.Floor(t) && t > 0)
            plan["top"] = top.TryGetInt64(out var whole) ? whole : t;
        if (counted is not null) plan["of"] = counted.Ref;
        if (sum is not null) plan["sum"] = sum;
        return new JsonObject { ["plan"] = plan };
    }

    private static JsonObject Problem(string problem, string? key = null, string? value = null)
    {
        var read = new JsonObject { ["problem"] = problem };
        if (key is not null) read[key] = value;
        return read;
    }

    /// <summary>The JSON object in the reply's last fenced block — or the reply itself — or null.</summary>
    private static JsonElement? ObjectOf(string reply)
    {
        var blocks = Fenced().Matches(reply).Select(m => m.Groups[1].Value).Reverse();
        foreach (var text in blocks.Append(reply))
        {
            var start = text.IndexOf('{');
            var end = text.LastIndexOf('}');
            if (start < 0 || end < start) continue;
            try
            {
                using var parsed = JsonDocument.Parse(text[start..(end + 1)]);
                if (parsed.RootElement.ValueKind == JsonValueKind.Object) return parsed.RootElement.Clone();
            }
            catch (JsonException)
            {
                // Not JSON: the next candidate, if any.
            }
        }
        return null;
    }

    /// <summary>The items of an array the plan holds under <paramref name="key"/>; none when it holds no array there.</summary>
    private static IReadOnlyList<JsonElement> Items(JsonElement asked, string key) =>
        asked.TryGetProperty(key, out var items) && items.ValueKind == JsonValueKind.Array ? [.. items.EnumerateArray()] : [];

    /// <summary>What the plan holds under <paramref name="key"/>, unless it is missing, null or empty text.</summary>
    private static JsonElement? Given(JsonElement asked, string key) =>
        asked.TryGetProperty(key, out var value) && value.ValueKind != JsonValueKind.Null
        && !(value.ValueKind == JsonValueKind.String && value.GetString() == "") ? value : null;

    /// <summary>
    /// A column by its name or label — or, counting a referring template, a field of the asked one as the referring template
    /// reaches it through the field naming it (<c>업소유형</c> of the business is <c>업소.업소유형</c> of its inspection).
    /// </summary>
    private static PlanColumn? ColumnOf(IReadOnlyList<PlanColumn> of, JsonElement? text, IReadOnlyList<string>? via = null)
    {
        var wanted = Trim(text is null or { ValueKind: JsonValueKind.Null } ? "" : Text(text));
        if (wanted.StartsWith('@')) wanted = wanted[1..];
        if (of.FirstOrDefault(f => f.Name == wanted || f.Label == wanted) is { } column) return column;
        var reached = (via ?? []).SelectMany(v => of.Where(f => f.Name == $"{v}.{wanted}")).ToList();
        return reached.Count == 1 ? reached[0] : null;
    }

    /// <summary>
    /// Whether <paramref name="question"/> names the choice <paramref name="value"/> of <paramref name="field"/> — as
    /// written, by the label the form shows for it, or without a part in parentheses ("Risk 1" for <c>Risk 1 (High)</c>) —
    /// letter case and spaces aside.
    /// </summary>
    private static bool NamesChoice(string question, string value, PlanColumn field)
    {
        static string Plain(string text) => Spaces().Replace(text.ToLowerInvariant(), "");
        var said = Plain(question);
        string? label = field.OptionLabels is { } labels && labels.TryGetValue(value, out var l) ? l : null;
        return new[] { value, label, Parenthesised().Replace(value, " ") }
            .Where(text => !string.IsNullOrEmpty(text) && Plain(text).Length > 0)
            .Any(text => said.Contains(Plain(text!), StringComparison.Ordinal));
    }

    private static IReadOnlyList<string> Choices(PlanColumn field) => field.Options ?? [];

    private static string TemplateId(string reference) => reference.LastIndexOf('@') is var at and >= 0 ? reference[..at] : reference;

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Text trimmed of white space, the byte order mark among it, as a reply's text is read.</summary>
    private static string Trim(string text) => text.Trim().Trim('﻿').Trim();

    /// <summary>
    /// A value of the reply as text, as a script would write it: a missing one <c>undefined</c>, null <c>null</c>, a number
    /// in its shortest form, an array its items joined by commas, an object <c>[object Object]</c>.
    /// </summary>
    private static string Text(JsonElement? value) => value switch
    {
        null => "undefined",
        { ValueKind: JsonValueKind.String } s => s.GetString()!,
        { ValueKind: JsonValueKind.Number } n => Number(n),
        { ValueKind: JsonValueKind.True } => "true",
        { ValueKind: JsonValueKind.False } => "false",
        { ValueKind: JsonValueKind.Null } => "null",
        { ValueKind: JsonValueKind.Array } a => string.Join(",", a.EnumerateArray().Select(i => i.ValueKind == JsonValueKind.Null ? "" : Text(i))),
        _ => "[object Object]",
    };

    /// <summary>A number of the reply as text: a whole one without a fraction, any other in its shortest round-trip form.</summary>
    private static string Number(JsonElement number)
    {
        var value = number.GetDouble();
        if (value == 0) return "0";
        if (value == Math.Floor(value) && Math.Abs(value) < 1e21) return value.ToString("F0", CultureInfo.InvariantCulture);
        return Regex.Replace(value.ToString("R", CultureInfo.InvariantCulture), "E([+-])0*([0-9]+)", m => $"e{m.Groups[1].Value}{m.Groups[2].Value}");
    }
}
