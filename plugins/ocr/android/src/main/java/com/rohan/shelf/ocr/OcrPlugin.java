package com.rohan.shelf.ocr;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;

import androidx.annotation.NonNull;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.OnFailureListener;
import com.google.android.gms.tasks.OnSuccessListener;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import java.io.File;
import java.io.InputStream;

/**
 * On-device OCR via ML Kit Latin Text Recognition. No network.
 * Accepts a local filesystem path or file:// / content:// URI.
 */
@CapacitorPlugin(name = "Ocr")
public class OcrPlugin extends Plugin {

    @PluginMethod
    public void recognize(PluginCall call) {
        String path = call.getString("path", null);
        String imageRef = call.getString("imageRef", null);
        String src = path != null && !path.isEmpty() ? path : imageRef;
        if (src == null || src.isEmpty()) {
            call.reject("path or imageRef is required");
            return;
        }

        InputImage image;
        try {
            image = loadImage(src);
        } catch (Exception e) {
            call.reject("Could not load image: " + e.getMessage(), e);
            return;
        }
        if (image == null) {
            call.reject("Could not decode image.");
            return;
        }

        TextRecognizer recognizer =
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);

        recognizer.process(image)
            .addOnSuccessListener(new OnSuccessListener<Text>() {
                @Override
                public void onSuccess(Text result) {
                    JSObject ret = new JSObject();
                    ret.put("text", result.getText() != null ? result.getText() : "");
                    JSArray blocks = new JSArray();
                    for (Text.TextBlock block : result.getTextBlocks()) {
                        JSObject b = new JSObject();
                        b.put("text", block.getText());
                        if (block.getBoundingBox() != null) {
                            JSObject box = new JSObject();
                            box.put("left", block.getBoundingBox().left);
                            box.put("top", block.getBoundingBox().top);
                            box.put("right", block.getBoundingBox().right);
                            box.put("bottom", block.getBoundingBox().bottom);
                            b.put("boundingBox", box);
                        }
                        blocks.put(b);
                    }
                    ret.put("blocks", blocks);
                    call.resolve(ret);
                    recognizer.close();
                }
            })
            .addOnFailureListener(new OnFailureListener() {
                @Override
                public void onFailure(@NonNull Exception e) {
                    call.reject("OCR failed: " + e.getMessage(), e);
                    recognizer.close();
                }
            });
    }

    private InputImage loadImage(String src) throws Exception {
        if (src.startsWith("content://") || src.startsWith("file://")) {
            Uri uri = Uri.parse(src);
            if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                Bitmap bmp = BitmapFactory.decodeFile(uri.getPath());
                if (bmp == null) return null;
                return InputImage.fromBitmap(bmp, 0);
            }
            InputStream in = getContext().getContentResolver().openInputStream(uri);
            if (in == null) return null;
            Bitmap bmp = BitmapFactory.decodeStream(in);
            in.close();
            if (bmp == null) return null;
            return InputImage.fromBitmap(bmp, 0);
        }
        // Absolute path or Capacitor filesystem path
        String filePath = src;
        if (src.startsWith("/")) {
            filePath = src;
        } else {
            // Relative to app files dir
            File f = new File(getContext().getFilesDir(), src);
            if (f.exists()) filePath = f.getAbsolutePath();
        }
        Bitmap bmp = BitmapFactory.decodeFile(filePath);
        if (bmp == null) {
            // Try as-is one more time
            File f = new File(src);
            if (f.exists()) bmp = BitmapFactory.decodeFile(f.getAbsolutePath());
        }
        if (bmp == null) return null;
        return InputImage.fromBitmap(bmp, 0);
    }
}
