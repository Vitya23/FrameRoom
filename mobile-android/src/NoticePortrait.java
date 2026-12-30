package app.frameroom.companion;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;

/** The Android status bar uses the monochrome FR mask. A large icon can
 * also carry the original two-colour mark when System UI has no chat badge. */
final class NoticePortrait {
    private NoticePortrait(){}
    static Bitmap make(Context app,Bitmap face,boolean systemBadge){
        try{
            final int size=112;
            Bitmap result=Bitmap.createBitmap(size,size,Bitmap.Config.ARGB_8888);
            Canvas canvas=new Canvas(result);
            Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
            if(face==null){
                logo(app,canvas,paint,56,56,56);
                return result;
            }
            // Fit a centre crop into the circle, including transparent avatar frames.
            float r=systemBadge?56:52;
            paint.setColor(0xff1d1936);
            canvas.drawCircle(r,r,r,paint);
            BitmapShader pixels=new BitmapShader(face,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);
            float scale=2*r/Math.min(face.getWidth(),face.getHeight());
            Matrix matrix=new Matrix();
            matrix.setScale(scale,scale);
            matrix.postTranslate(r-face.getWidth()*scale/2,r-face.getHeight()*scale/2);
            pixels.setLocalMatrix(matrix);
            paint.setShader(pixels);
            canvas.drawCircle(r,r,r,paint);
            paint.setShader(null);
            if(!systemBadge){
                paint.setColor(0xffffffff);
                canvas.drawCircle(87,87,25,paint);
                logo(app,canvas,paint,87,87,21);
            }
            return result;
        }catch(RuntimeException unavailable){return face;}
    }
    private static void logo(Context app,Canvas canvas,Paint paint,int x,int y,int radius){
        paint.setColor(0xff1d1936);
        canvas.drawCircle(x,y,radius,paint);
        Drawable mark=app.getDrawable(R.drawable.fr_launcher_foreground);
        // The adaptive launcher foreground includes its own safe-zone inset.
        int half=radius*4/3;
        mark.setBounds(x-half,y-half,x+half,y+half);
        mark.draw(canvas);
    }
}
