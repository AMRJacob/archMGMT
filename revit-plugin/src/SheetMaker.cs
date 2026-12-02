using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;

namespace ArchMgmt
{
    /// <summary>Makes Revit sheets for archMGMT sheets that don't have one yet.</summary>
    internal static class SheetMaker
    {
        /// <summary>Title block types in the model, most used first (the first is the suggested one).</summary>
        public static object TitleBlocks(UIApplication app)
        {
            var doc = app.ActiveUIDocument?.Document;
            if (doc == null || doc.IsFamilyDocument) return new object[0];
            var used = new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_TitleBlocks).WhereElementIsNotElementType()
                .Select(e => e.GetTypeId()).GroupBy(id => id).ToDictionary(g => g.Key, g => g.Count());
            return new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_TitleBlocks).WhereElementIsElementType()
                .Cast<FamilySymbol>()
                .Select(t => new { t, n = used.TryGetValue(t.Id, out var c) ? c : 0 })
                .OrderByDescending(x => x.n).ThenBy(x => x.t.FamilyName).ThenBy(x => x.t.Name)
                .Select(x => new Dictionary<string, object> { ["id"] = x.t.UniqueId, ["name"] = x.t.FamilyName + ": " + x.t.Name, ["used"] = x.n })
                .ToList();
        }

        /// <summary>
        /// sheets: (key, number, name). titleBlock: a title block type's UniqueId, or blank for none.
        /// Returns key → { id: new sheet's UniqueId } or { error }. Each sheet succeeds or fails on its own.
        /// </summary>
        public static object Create(UIApplication app, List<(string key, string number, string name)> sheets, string titleBlock)
        {
            var doc = app.ActiveUIDocument?.Document;
            if (doc == null || doc.IsFamilyDocument) throw new InvalidOperationException("Open a project in Revit first.");
            if (doc.IsReadOnly) throw new InvalidOperationException("This model is read-only.");

            var tb = ElementId.InvalidElementId;
            if (!string.IsNullOrEmpty(titleBlock))
            {
                if (doc.GetElement(titleBlock) is FamilySymbol fs) tb = fs.Id;
                else throw new InvalidOperationException("That title block isn't in this model any more.");
            }
            var taken = new HashSet<string>(new FilteredElementCollector(doc).OfClass(typeof(ViewSheet)).Cast<ViewSheet>()
                .Select(s => s.SheetNumber ?? ""), StringComparer.OrdinalIgnoreCase);

            var result = new Dictionary<string, object>();
            using (var t = new Transaction(doc, "archMGMT: new sheets"))
            {
                t.Start();
                if (tb != ElementId.InvalidElementId && doc.GetElement(tb) is FamilySymbol sym && !sym.IsActive) sym.Activate();
                foreach (var (key, number, name) in sheets)
                {
                    var num = (number ?? "").Trim();
                    if (num.Length > 0 && taken.Contains(num)) { result[key] = Err($"Revit already has a sheet {num}."); continue; }
                    using (var sub = new SubTransaction(doc))
                    {
                        sub.Start();
                        try
                        {
                            var s = ViewSheet.Create(doc, tb);
                            if (num.Length > 0) s.SheetNumber = num;
                            if (!string.IsNullOrWhiteSpace(name)) s.Name = name.Trim();
                            sub.Commit();
                            taken.Add(s.SheetNumber ?? "");
                            result[key] = new Dictionary<string, object> { ["id"] = s.UniqueId, ["number"] = s.SheetNumber ?? "" };
                        }
                        catch (Exception ex)
                        {
                            sub.RollBack();
                            result[key] = Err(ex.Message);
                        }
                    }
                }
                if (t.Commit() != TransactionStatus.Committed) throw new InvalidOperationException("Revit didn't make the sheets.");
            }
            return result;
        }

        private static object Err(string m) => new Dictionary<string, object> { ["error"] = m };
    }
}
