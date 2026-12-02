using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;

namespace ArchMgmt
{
    /// <summary>
    /// The "archMGMT Sheet" parameter on sheets: the archMGMT sheet each Revit sheet is linked to ("A101 Floor Plan"),
    /// blank when it isn't linked. archMGMT's database stays the record of the link; this copy is there so a Project
    /// Browser organization (or a sheet schedule) can filter, group or sort by it. The pane sends the values whenever
    /// the model or the project's sheets change, and only sheets whose value differs are written.
    /// </summary>
    internal static class SheetLinkParam
    {
        public const string Name = "archMGMT Sheet";
        /// <summary>Fixed, so every model (and any office template) shares the same parameter.</summary>
        public static readonly Guid Id = new Guid("5abcee35-bce3-47f4-8162-b44785826b29");

        /// <summary>values: Revit sheet UniqueId → text to show (blank = not linked). Sheets not listed are left alone.</summary>
        public static object Sync(UIApplication uiapp, Dictionary<string, string> values)
        {
            var doc = uiapp.ActiveUIDocument?.Document;
            if (doc == null || doc.IsFamilyDocument || doc.IsReadOnly || values.Count == 0) return Result(0, 0);

            var sheets = new FilteredElementCollector(doc).OfClass(typeof(ViewSheet)).Cast<ViewSheet>().Where(s => !s.IsTemplate).ToList();
            // Missing, or no longer on sheets (someone removed it under Manage › Project Parameters): add it again.
            var param = SharedParameterElement.Lookup(doc, Id);
            if (param != null && sheets.Count > 0 && sheets[0].get_Parameter(Id) == null) param = null;
            var changes = new List<(ViewSheet sheet, string value)>();
            foreach (var s in sheets)
            {
                if (!values.TryGetValue(s.UniqueId, out var want)) continue;
                want ??= "";
                var have = param == null ? "" : s.get_Parameter(Id)?.AsString() ?? "";
                if (have != want) changes.Add((s, want));
            }
            if (param != null && changes.Count == 0) return Result(0, 0);

            // In a shared model, only sheets nobody else has borrowed can be written; the rest catch up later.
            int skipped = 0;
            if (doc.IsWorkshared && changes.Count > 0)
            {
                var mine = new HashSet<ElementId>(WorksharingUtils.CheckoutElements(doc, changes.Select(c => c.sheet.Id).ToList()));
                skipped = changes.Count(c => !mine.Contains(c.sheet.Id));
                changes = changes.Where(c => mine.Contains(c.sheet.Id)).ToList();
            }

            using (var t = new Transaction(doc, "archMGMT sheet links"))
            {
                t.Start();
                if (param == null) Create(uiapp, doc);
                foreach (var (sheet, value) in changes) sheet.get_Parameter(Id)?.Set(value);
                if (t.Commit() != TransactionStatus.Committed) throw new InvalidOperationException("Revit didn't save the archMGMT Sheet parameter.");
            }
            return Result(changes.Count, skipped);
        }

        private static object Result(int written, int skipped) =>
            new Dictionary<string, object> { ["written"] = written, ["skipped"] = skipped };

        /// <summary>Add the shared parameter to the model's sheets, from a throwaway shared-parameter file.</summary>
        private static void Create(UIApplication uiapp, Document doc)
        {
            var app = uiapp.Application;
            var previous = app.SharedParametersFilename;
            var file = Path.Combine(Path.GetTempPath(), "archMGMT-params-" + Guid.NewGuid().ToString("N") + ".txt");
            File.WriteAllText(file, "");
            try
            {
                app.SharedParametersFilename = file;
                var defs = app.OpenSharedParameterFile() ?? throw new InvalidOperationException("Revit couldn't open a shared parameter file.");
                var group = defs.Groups.get_Item("archMGMT") ?? defs.Groups.Create("archMGMT");
                var def = group.Definitions.get_Item(Name) ?? group.Definitions.Create(new ExternalDefinitionCreationOptions(Name, SpecTypeId.String.Text)
                {
                    GUID = Id,
                    // Kept by archMGMT; edit the link in the archMGMT pane instead.
                    UserModifiable = false,
                    Description = "The archMGMT sheet this sheet is linked to. Set by the archMGMT add-in; blank when not linked.",
                });
                var cats = app.Create.NewCategorySet();
                cats.Insert(Category.GetCategory(doc, BuiltInCategory.OST_Sheets));
                if (!doc.ParameterBindings.Insert(def, app.Create.NewInstanceBinding(cats), GroupTypeId.IdentityData))
                    throw new InvalidOperationException("Revit couldn't add the archMGMT Sheet parameter to sheets.");
            }
            finally
            {
                try { app.SharedParametersFilename = previous ?? ""; } catch { /* leave Revit's setting as Revit allows */ }
                try { File.Delete(file); } catch { /* temp file */ }
            }
        }
    }
}
