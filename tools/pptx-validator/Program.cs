// Validates PowerPoint files against the Open XML schema with the Open XML SDK validator (T4).
// Prints one line per error: "<file>: <part> <xpath>: <description>". Exit code 0 when every file
// has zero errors, 3 when any file has an error or cannot be opened, 2 on a usage error. "Errors
// found" is not 1, because nix and a failed .NET build exit 1.
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Validation;

if (args.Length == 0)
{
    Console.Error.WriteLine("usage: pptx-validator <file.pptx> [more.pptx ...]");
    return 2;
}

var validator = new OpenXmlValidator(FileFormatVersions.Microsoft365);
var failed = false;
foreach (var path in args)
{
    var errors = 0;
    try
    {
        using var document = PresentationDocument.Open(path, false);
        foreach (var error in validator.Validate(document))
        {
            errors++;
            var part = error.Part?.Uri.ToString() ?? "(package)";
            Console.WriteLine($"{path}: {part} {error.Path?.XPath}: {error.Description}");
        }
    }
    catch (Exception exception)
    {
        // A part that is not well-formed XML stops the SDK before validation; the part name is in the message.
        errors++;
        Console.WriteLine($"{path}: cannot validate: {exception.GetType().Name}: {exception.Message}");
    }
    Console.WriteLine($"{path}: {errors} error(s)");
    failed |= errors > 0;
}
return failed ? ErrorsFound : 0;

partial class Program
{
    const int ErrorsFound = 3;
}
