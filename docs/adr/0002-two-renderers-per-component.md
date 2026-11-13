# Two renderers per component, not measured browser boxes

Editable PowerPoint is the owner's most important output. We decided that each component has an HTML renderer and a PowerPoint renderer that read the same content, style values and slide grid, and that the PowerPoint theme and slide master are generated from the style. We do not lay slides out in Chrome and copy the measured boxes into PowerPoint: every tool that does so (the earlier html2pptx route used here, dom-to-pptx, the Slidev and Marp editable exports) reports text reflow and font failures, and the owner's existing files built that way are pictures with text on top.

## Consequences

Every slide component costs two renderers. Text fit between Chrome and PowerPoint is the main risk and is tested in a spike before the catalogue is built.
